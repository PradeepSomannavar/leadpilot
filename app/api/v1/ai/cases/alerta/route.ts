/**
 * GET/PUT/DELETE /api/v1/ai/cases/alerta — the case-alert configuration for the
 * team's WhatsApp (migration 0292).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { isMfaOutstanding } from "@/lib/auth/server";
import { env } from "@/lib/env";
import { mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { carregarModeloDoAviso, type MotivoDoModeloRecusado } from "@/lib/escalacao/modelo-do-aviso";
import { limparCacheDoNumeroInterno } from "@/lib/escalacao/numero-interno-de-aviso";
import { lerEstadoDaTelaDeAviso } from "@/lib/escalacao/tela-do-aviso";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The body. `strict()` because an extra field is always a mistake: a caller sending
 * `ligado` alongside `on` is using an API version that does not exist.
 */
const requestSchema = z
  .object({
    channel_session_id: z.string().uuid(),
    telefone: z
      .string()
      .trim()
      .regex(/^\+[1-9][0-9]{7,14}$/),
    rotulo: z.string().trim().max(60).nullable().optional(),
    ligado: z.boolean(),
    resposta_whatsapp_habilitada: z.boolean().default(false),
    /** `true` = "I know this number belongs to one of my customers, and I still want to proceed." */
    confirma_contato: z.boolean().optional(),
    /**
     * HOW to choose the recipient (#3803). `fixo` is the longstanding behavior and the
     * column default;
     */
    destino_modo: z.enum(["fixo", "responsavel"]).default("fixo"),
    /**
     * Each team member's WhatsApp, written in the SAME transaction as the
     * configuration (the database function performs both writes).
     */
    responsaveis: z
      .array(
        z
          .object({
            user_id: z.string().uuid(),
            whatsapp: z.string().trim().nullable().optional(),
          })
          .strict(),
      )
      .max(200)
      .optional(),
    /**
     * The approved template used for the alert when the connection can only send templates
     * (migration 9094). Missing/`null` = no template:
     */
    modelo_id: z.string().uuid().nullable().optional(),
  })
  .strict();

/**
 * Why the selected template is unsuitable — the message for each reason from the single rule
 * (`lib/escalacao/modelo-do-aviso.ts`).
 */
const TEMPLATE_REJECTIONS: Record<
  MotivoDoModeloRecusado,
  { status: 422 | 503; frase: string }
> = {
  inexistente: {
    status: 422,
    frase: "That template no longer exists in this account. Choose another approved template.",
  },
  outra_conexao: {
    status: 422,
    frase: "That template doesn't belong to the chosen connection. Choose one of its approved templates.",
  },
  nao_aprovado: {
    status: 422,
    frase: "That template is not approved yet. Choose an approved template.",
  },
  variaveis: {
    status: 422,
    frase: "The template needs exactly one variable, in its text — that's where the alert goes.",
  },
  indeterminado: {
    status: 503,
    frase: "Couldn't check the template right now. Try again in a moment.",
  },
};

/** What each RPC exception becomes on the wire. */
const RPC_REJECTIONS = {
  aviso_de_caso_forbidden: {
    code: "forbidden_role",
    status: 403 as const,
    frase: "Only account administrators can set up the WhatsApp notification.",
  },
  aviso_de_caso_mfa_required: {
    code: "mfa_required",
    status: 403 as const,
    frase: "Confirm your identity to change the WhatsApp notification.",
  },
  aviso_de_caso_telefone_invalido: {
    code: "validation_failed",
    status: 422 as const,
    frase: "That number isn't valid. Use the country code, for example +55 31 99999-8888.",
  },
  aviso_de_caso_canal_invalido: {
    code: "aviso_canal_invalido",
    status: 422 as const,
    frase: "The chosen connection no longer exists in this account. Choose another one.",
  },
  aviso_de_caso_numero_da_propria_org: {
    code: "aviso_numero_da_propria_org",
    status: 422 as const,
    frase:
      "That's one of your account's connected numbers. It can't receive the alerts, or one would keep replying to the other endlessly.",
  },
  aviso_de_caso_destino_invalido: {
    code: "validation_failed",
    status: 422 as const,
    frase: "Choose a valid destination: the company's number or the person handling the conversation.",
  },
  aviso_de_caso_whatsapp_invalido: {
    code: "validation_failed",
    status: 422 as const,
    frase: "One of the team's WhatsApp numbers isn't valid. Use the country code, e.g. +1 415 555 0100.",
  },
  aviso_de_caso_numero_de_cliente: {
    code: "aviso_numero_de_cliente",
    status: 422 as const,
    frase:
      "That number already belongs to one of your customers. If you continue, their messages stop reaching the CRM.",
  },
  aviso_de_caso_modelo_invalido: {
    code: "aviso_modelo_invalido",
    status: 422 as const,
    frase: "That template doesn't belong to the chosen connection. Choose one of its approved templates.",
  },
} as const;

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;

  const db = await createClient();
  const state = await lerEstadoDaTelaDeAviso({
    db,
    admin: createAdminClient(),
    organizationId: authz.org.orgId,
    urlPublica: env.NEXT_PUBLIC_APP_URL,
  });
  return ok(state, { requestId });
}

export async function PUT(req: NextRequest): Promise<Response> {
  // FIRST step in the handler. A platform admin in read-only impersonation
  // cannot change where customer alerts are sent.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid body."), 400, { requestId });
  }
  const parsed = requestSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const payloadData = parsed.data;

  // SESSION client: the RPC is `security definer` and reads `auth.uid()` to determine
  // WHO is writing.
  const db = await createClient();

  // Is the template suitable? The single rule runs BEFORE the RPC: the database checks
  // that it belongs to this organization and connection, but "approved" and "one variable" live in …
  const templateId = payloadData.modelo_id ?? null;
  if (templateId) {
    const assessment = await carregarModeloDoAviso(db, {
      organizationId: authz.org.orgId,
      channelSessionId: payloadData.channel_session_id,
      modeloId: templateId,
    });
    if (!assessment.ok) {
      const recusa = TEMPLATE_REJECTIONS[assessment.motivo];
      return fail(
        recusa.status === 503 ? "unavailable" : "aviso_modelo_invalido",
        t(recusa.frase),
        recusa.status,
        { requestId },
      );
    }
  }

  const { data, error } = await db.rpc(
    "fn_definir_aviso_de_caso" as never,
    {
      p_org: authz.org.orgId,
      p_channel: payloadData.channel_session_id,
      p_telefone: payloadData.telefone,
      p_rotulo: payloadData.rotulo ?? null,
      p_ligado: payloadData.ligado,
      p_confirma_contato: payloadData.confirma_contato ?? false,
      p_resposta_whatsapp_habilitada: payloadData.resposta_whatsapp_habilitada,
      p_destino_modo: payloadData.destino_modo,
      // The route does NOT normalize: the database function body does, using the same
      // rule as the UI (`normalizarTelefoneDeAviso`).
      p_responsaveis:
        payloadData.responsaveis === undefined ? null : payloadData.responsaveis,
      p_modelo: templateId,
    } as never,
  );

  if (error) {
    const recusa = Object.entries(RPC_REJECTIONS).find(([name]) =>
      (error.message ?? "").includes(name),
    )?.[1];
    if (recusa) return fail(recusa.code, t(recusa.frase), recusa.status, { requestId });
    return fail("internal_error", t("We couldn't save the alert."), 500, { requestId });
  }

  const result = (data ?? {}) as {
    trocou_numero?: boolean;
    antes_ligado?: boolean;
/** #3900 — the destination is the WhatsApp number of an active team member. */
    destino_e_de_membro?: boolean;
  };

  // ⚠️ The number is stored MASKED. `api_audit_log` is append-only — no UPDATE or
  // DELETE for any role, including `service_role` — so anything written there …
  void audit({
    action: "ai.case_alert_settings_changed",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "config_aviso_de_caso",
    resourceId: authz.org.orgId,
    metadata: {
      destino_mascarado: mascara(payloadData.telefone),
      trocou_numero: Boolean(result.trocou_numero),
      antes_ligado: Boolean(result.antes_ligado),
      depois_ligado: payloadData.ligado,
      resposta_whatsapp_habilitada: payloadData.resposta_whatsapp_habilitada,
      canal: payloadData.channel_session_id,
      modelo: templateId,
      confirmou_contato: payloadData.confirma_contato ?? false,
      // WHICH rule authorized a destination that is already a customer (#3900). The
      // database says whether the number belongs to an active team member;
      autorizacao_do_destino: result.destino_e_de_membro
        ? "membro_da_equipe"
        : payloadData.confirma_contato
          ? "confirmacao_explicita"
          : "sem_confirmacao",
      // MODE is what changes the alert layout after this delivery, and the log is
      // append-only:
      destino_modo: payloadData.destino_modo,
      // Only people who RECEIVED a number: a missing key writes nothing (#3935), and `""`
      // writes null — counting both would report a number the database does not have.
      membros_com_whatsapp: (payloadData.responsaveis ?? []).filter(
        (r) => typeof r.whatsapp === "string" && r.whatsapp !== "",
      ).length,
    },
  });

  // The response is the full recalculated STATE, not `{ ok: true }`:
  const state = await lerEstadoDaTelaDeAviso({
    db,
    admin: createAdminClient(),
    organizationId: authz.org.orgId,
    urlPublica: env.NEXT_PUBLIC_APP_URL,
  });
  return ok(state, { requestId });
}

/** `DELETE` — removing the recipient. See the file header. */
export async function DELETE(_req: NextRequest): Promise<Response> {
  // FIRST step, as in PUT. Read-only impersonation cannot remove anyone's
  // configuration, and this guard closes the support access path for …
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  // The SAME check enforced by the RPC (`fn_session_mfa_proven`, via `isMfaOutstanding`):
  // anyone with a registered factor must also verify the code to REMOVE this.
  if (await isMfaOutstanding()) {
    return fail("mfa_required", t("Confirm two-step verification."), 403, { requestId });
  }

  // `select` after `delete`: without it, PostgREST does not return the removed row,
  // and the audit trail would lose the masked number — which is what …
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("config_aviso_de_caso" as never)
    .delete()
    .eq("organization_id" as never, authz.org.orgId)
    .select("telefone_destino, ligado, resposta_whatsapp_habilitada");

  if (error) {
    return fail("internal_error", t("We couldn't remove the recipient."), 500, {
      requestId,
    });
  }

  const removed =
    (
      (data ?? []) as Array<{
        telefone_destino?: string | null;
        ligado?: boolean | null;
        resposta_whatsapp_habilitada?: boolean | null;
      }>
    )[0] ?? null;

  // ⚠️ The rule's 30-second memo still contains the OLD configuration, and it is what
  // answers the ingestor for each incoming message:
  limparCacheDoNumeroInterno();

  // Removing no rows is not a mutation, and without a mutation there is nothing to audit —
  // the same rule as the push subscription that was already absent.
  if (removed) {
    void audit({
      action: "ai.case_alert_settings_removed",
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      resourceType: "config_aviso_de_caso",
      resourceId: authz.org.orgId,
      metadata: {
        // Masked for the SAME reason as PUT: `api_audit_log` is append-only and the
        // LGPD cascade does not reach it.
        destino_mascarado: mascara(removed.telefone_destino ?? ""),
        // The pause decision AS IT WAS, and nothing more: this handler does not
        // write `ligado` anywhere, so this field records …
        antes_ligado: Boolean(removed.ligado),
        resposta_whatsapp_habilitada: Boolean(removed.resposta_whatsapp_habilitada),
      },
    });
  }

  const db = await createClient();
  const state = await lerEstadoDaTelaDeAviso({
    db,
    admin,
    organizationId: authz.org.orgId,
    urlPublica: env.NEXT_PUBLIC_APP_URL,
  });
  return ok(state, { requestId });
}
