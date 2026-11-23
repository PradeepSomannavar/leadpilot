/**
 * GET/PUT /api/v1/agenda/aviso — the owner's appointment notification
 * configuration on WhatsApp (migration 0753).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { confereGrupoDaConexao } from "@/lib/agenda/grupo-do-aviso-de-agendamento";
import { lerEstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { limparCacheDoNumeroInterno } from "@/lib/escalacao/numero-interno-de-aviso";
import { criarDepsDeGrupos } from "@/lib/grupos/servico";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const RESOURCE = "config_aviso_de_agendamento";

/**
 * When `usa_numero_do_aviso_de_caso` is enabled, connection and number are
 * not sent (and are ignored by the RPC);
 */
const body = z
  .object({
    usa_numero_do_aviso_de_caso: z.boolean(),
    channel_session_id: z.string().uuid().nullable().optional(),
    telefone: z
      .string()
      .trim()
      .regex(/^\+[1-9][0-9]{7,14}$/)
      .nullable()
      .optional(),
    /** A group from the same connection, an ADDITIONAL destination; `null` removes it. */
    grupo: z
      .string()
      .trim()
      .regex(/^[\d-]+@g\.us$/)
      .nullable()
      .optional(),
    ligado: z.boolean(),
    /**
     * Also send a reminder before each appointment (migration 9326). Missing =
     * keep the saved setting unchanged — the old form remains compatible.
     */
    lembrar_antes: z.boolean().optional(),
    /** `true` = "I know this number belongs to my customer, and I still want to proceed." */
    confirma_contato: z.boolean().optional(),
  })
  .strict()
  .refine((d) => d.usa_numero_do_aviso_de_caso || (!!d.channel_session_id && !!d.telefone), {
    message: "channel_session_id and phone are required without the case notification number",
  });

/** How each RPC exception maps to the wire format. Names are part of the 0753 contract. */
const RPC_REJECTIONS = {
  aviso_de_agendamento_forbidden: {
    code: "forbidden_role",
    status: 403 as const,
    frase: "Only whoever manages the account can set up the appointment alert.",
  },
  aviso_de_agendamento_mfa_required: {
    code: "mfa_required",
    status: 403 as const,
    frase: "Confirm your identity to change the appointment alert.",
  },
  aviso_de_agendamento_sem_aviso_de_caso: {
    code: "aviso_sem_aviso_de_caso",
    status: 422 as const,
    frase: "The case alert doesn't have a number yet. Choose a number just for the calendar.",
  },
  aviso_de_agendamento_telefone_invalido: {
    code: "validation_failed",
    status: 422 as const,
    frase: "That number isn't valid. Use the country code, for example +55 31 99999-8888.",
  },
  aviso_de_agendamento_canal_invalido: {
    code: "aviso_canal_invalido",
    status: 422 as const,
    frase: "The chosen connection no longer exists in this account. Choose another one.",
  },
  aviso_de_agendamento_numero_da_propria_org: {
    code: "aviso_numero_da_propria_org",
    status: 422 as const,
    frase:
      "That's one of your account's connected numbers. It can't receive the alerts, or one would keep replying to the other endlessly.",
  },
  aviso_de_agendamento_grupo_invalido: {
    code: "validation_failed",
    status: 422 as const,
    frase: "That group isn't valid. Choose a group from the list.",
  },
  aviso_de_agendamento_sem_config: {
    code: "validation_failed",
    status: 422 as const,
    frase: "First save the number that receives the alerts.",
  },
  aviso_de_agendamento_numero_de_cliente: {
    code: "aviso_numero_de_cliente",
    status: 422 as const,
    frase:
      "That number already belongs to one of your customers. If you continue, their messages stop reaching the CRM.",
  },
} as const;

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: RESOURCE });
  if (!authz.ok) return authz.response;

  const db = await createClient();
  return ok(await lerEstadoDaTelaDoAvisoDeAgendamento(db, authz.org.orgId), { requestId });
}

export async function PUT(req: NextRequest): Promise<Response> {
  // FIRST step: read-only support cannot change where customer notifications go.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: RESOURCE });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid body."), 400, { requestId });
  }
  const parsed = body.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const requestData = parsed.data;

  // SESSION client: the RPC reads `auth.uid()` to identify the writer.
  const db = await createClient();

  // The RPC checks only the group's format. Only the channel can verify that
  // it belongs to this connection — using the same list shown by the screen
  // (`lib/agenda/grupo-do-aviso-de-agendamento.ts`).
  if (requestData.grupo) {
    const before = await lerEstadoDaTelaDoAvisoDeAgendamento(db, authz.org.orgId);
    const connection = requestData.usa_numero_do_aviso_de_caso
      ? (before.aviso_de_caso?.channel_session_id ?? null)
      : (requestData.channel_session_id ?? null);
    const verification = await confereGrupoDaConexao(criarDepsDeGrupos(createAdminClient()), {
      organizationId: authz.org.orgId,
      channelSessionId: connection,
      grupo: requestData.grupo,
      grupoAtual: before.config?.grupo ?? null,
      // The EFFECTIVE connection used when the group was saved: when using the
      // case-notification number, it is that connection, not this null column.
      conexaoAtual: before.config
        ? before.config.usa_numero_do_aviso_de_caso
          ? (before.aviso_de_caso?.channel_session_id ?? null)
          : before.config.channel_session_id
        : null,
    });
    if (verification === "fora_da_conexao") {
      const recusa = RPC_REJECTIONS.aviso_de_agendamento_grupo_invalido;
      return fail(recusa.code, t(recusa.frase), recusa.status, { requestId });
    }
    if (verification === "sem_resposta") {
      return fail(
        "channel_unavailable",
        t("This connection's WhatsApp didn't respond, and the group couldn't be checked. Try again."),
        502,
        { requestId },
      );
    }
  }
  const { data, error } = await db.rpc(
    "fn_definir_aviso_de_agendamento" as never,
    {
      p_org: authz.org.orgId,
      p_usa_numero_do_aviso_de_caso: requestData.usa_numero_do_aviso_de_caso,
      p_channel: requestData.usa_numero_do_aviso_de_caso ? null : (requestData.channel_session_id ?? null),
      p_telefone: requestData.usa_numero_do_aviso_de_caso ? null : (requestData.telefone ?? null),
      p_ligado: requestData.ligado,
      p_confirma_contato: requestData.confirma_contato ?? false,
      p_grupo: requestData.grupo ?? null,
    } as never,
  );

  if (error) {
    const recusa = Object.entries(RPC_REJECTIONS).find(([name]) => (error.message ?? "").includes(name))?.[1];
    if (recusa) return fail(recusa.code, t(recusa.frase), recusa.status, { requestId });
    return fail("internal_error", t("We couldn't save the alert."), 500, { requestId });
  }

  limparCacheDoNumeroInterno();
  const result = (data ?? {}) as { trocou_numero?: boolean; antes_ligado?: boolean };

  // The pre-appointment reminder is a second setting (9326), applied after the
  // first: the configuration row already exists here.
  let previouslyReminded: boolean | null = null;
  if (requestData.lembrar_antes !== undefined) {
    const reminder = await db.rpc(
      "fn_definir_lembrete_do_aviso_de_agendamento" as never,
      { p_org: authz.org.orgId, p_lembrar: requestData.lembrar_antes } as never,
    );
    if (reminder.error) {
      const recusa = Object.entries(RPC_REJECTIONS).find(([name]) =>
        (reminder.error?.message ?? "").includes(name),
      )?.[1];
      if (recusa) return fail(recusa.code, t(recusa.frase), recusa.status, { requestId });
      return fail("internal_error", t("We couldn't save the alert."), 500, { requestId });
    }
    previouslyReminded = Boolean(reminder.data);
  }

  // Store the number MASKED: `api_audit_log` is append-only and is not covered
  // by the LGPD cascade.
  void audit({
    action: "agenda.aviso_whatsapp_configurado",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: RESOURCE,
    resourceId: authz.org.orgId,
    metadata: {
      usa_numero_do_aviso_de_caso: requestData.usa_numero_do_aviso_de_caso,
      destino_mascarado: requestData.usa_numero_do_aviso_de_caso || !requestData.telefone ? null : mascara(requestData.telefone),
      canal: requestData.usa_numero_do_aviso_de_caso ? null : (requestData.channel_session_id ?? null),
      trocou_numero: Boolean(result.trocou_numero),
      antes_ligado: Boolean(result.antes_ligado),
      depois_ligado: requestData.ligado,
      confirmou_contato: requestData.confirma_contato ?? false,
      com_grupo: Boolean(requestData.grupo),
      ...(requestData.lembrar_antes !== undefined
        ? { antes_lembrava: previouslyReminded, depois_lembra: requestData.lembrar_antes }
        : {}),
    },
  });

  return ok(await lerEstadoDaTelaDoAvisoDeAgendamento(db, authz.org.orgId), { requestId });
}
