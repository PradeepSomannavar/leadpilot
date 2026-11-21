/**
 * GET/PUT/DELETE /api/v1/ai/cases/alerta — a configuração do aviso de caso no
 * WhatsApp da equipe (migration 0292).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { mfaEmDivida } from "@/lib/auth/server";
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
 * O corpo. `strict()` porque um campo a mais aqui é sempre engano: quem manda
 * `ligado` junto de `on` está falando com uma versão da API que não existe.
 */
const corpo = z
  .object({
    channel_session_id: z.string().uuid(),
    telefone: z
      .string()
      .trim()
      .regex(/^\+[1-9][0-9]{7,14}$/),
    rotulo: z.string().trim().max(60).nullable().optional(),
    ligado: z.boolean(),
    resposta_whatsapp_habilitada: z.boolean().default(false),
    /** `true` = "eu sei que este número é um cliente meu, e quero mesmo assim". */
    confirma_contato: z.boolean().optional(),
    /**
     * COMO escolher quem recebe (#3803). `fixo` é o comportamento de sempre e o
     * default da coluna;
     */
    destino_modo: z.enum(["fixo", "responsavel"]).default("fixo"),
    /**
     * O WhatsApp de cada pessoa da equipe, gravado na MESMA transação da
     * configuração (a função do banco faz as duas escritas).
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
     * O modelo aprovado que leva o aviso quando a conexão só manda modelo
     * (migration 9094). Ausente/`null` = sem modelo:
     */
    modelo_id: z.string().uuid().nullable().optional(),
  })
  .strict();

/**
 * Por que o modelo escolhido não serve — a frase de cada motivo da regra única
 * (`lib/escalacao/modelo-do-aviso.ts`).
 */
const RECUSAS_DO_MODELO: Record<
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

/** O que cada exceção do RPC vira no wire. */
const RECUSAS_DO_RPC = {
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
  const estado = await lerEstadoDaTelaDeAviso({
    db,
    admin: createAdminClient(),
    organizationId: authz.org.orgId,
    urlPublica: env.NEXT_PUBLIC_APP_URL,
  });
  return ok(estado, { requestId });
}

export async function PUT(req: NextRequest): Promise<Response> {
  // PRIMEIRO passo do handler. Um admin de plataforma em acompanhamento
  // somente-leitura não muda para onde os avisos do cliente vão.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid body."), 400, { requestId });
  }
  const parsed = corpo.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const dados = parsed.data;

  // Client de SESSÃO: o RPC é `security definer` e lê `auth.uid()` para saber
  // QUEM está escrevendo.
  const db = await createClient();

  // O modelo serve? A regra única, ANTES do RPC: o banco confere que ele é
  // desta organização e desta conexão, mas "aprovado" e "uma variável" moram no …
  const modeloId = dados.modelo_id ?? null;
  if (modeloId) {
    const avaliacao = await carregarModeloDoAviso(db, {
      organizationId: authz.org.orgId,
      channelSessionId: dados.channel_session_id,
      modeloId,
    });
    if (!avaliacao.ok) {
      const recusa = RECUSAS_DO_MODELO[avaliacao.motivo];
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
      p_channel: dados.channel_session_id,
      p_telefone: dados.telefone,
      p_rotulo: dados.rotulo ?? null,
      p_ligado: dados.ligado,
      p_confirma_contato: dados.confirma_contato ?? false,
      p_resposta_whatsapp_habilitada: dados.resposta_whatsapp_habilitada,
      p_destino_modo: dados.destino_modo,
      // A rota NÃO normaliza: quem normaliza é o corpo da função do banco, com a
      // mesma régua da tela (`normalizarTelefoneDeAviso`).
      p_responsaveis: dados.responsaveis === undefined ? null : dados.responsaveis,
      p_modelo: modeloId,
    } as never,
  );

  if (error) {
    const recusa = Object.entries(RECUSAS_DO_RPC).find(([nome]) =>
      (error.message ?? "").includes(nome),
    )?.[1];
    if (recusa) return fail(recusa.code, t(recusa.frase), recusa.status, { requestId });
    return fail("internal_error", t("We couldn't save the alert."), 500, { requestId });
  }

  const resultado = (data ?? {}) as {
    trocou_numero?: boolean;
    antes_ligado?: boolean;
    /** #3900 — o destino é o WhatsApp de um membro ativo da equipe. */
    destino_e_de_membro?: boolean;
  };

  // ⚠️ O número entra MASCARADO. `api_audit_log` é append-only — sem UPDATE nem
  // DELETE para papel nenhum, nem para `service_role` —, então o que entra ali …
  void audit({
    action: "ai.case_alert_settings_changed",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "config_aviso_de_caso",
    resourceId: authz.org.orgId,
    metadata: {
      destino_mascarado: mascara(dados.telefone),
      trocou_numero: Boolean(resultado.trocou_numero),
      antes_ligado: Boolean(resultado.antes_ligado),
      depois_ligado: dados.ligado,
      resposta_whatsapp_habilitada: dados.resposta_whatsapp_habilitada,
      canal: dados.channel_session_id,
      modelo: modeloId,
      confirmou_contato: dados.confirma_contato ?? false,
      // QUAL regra autorizou um destino que já é cliente (#3900). O banco diz se
      // o número é de um membro ativo da equipe;
      autorizacao_do_destino: resultado.destino_e_de_membro
        ? "membro_da_equipe"
        : dados.confirma_contato
          ? "confirmacao_explicita"
          : "sem_confirmacao",
      // O MODO é o que muda o desenho do aviso depois desta entrega, e o log é
      // append-only:
      destino_modo: dados.destino_modo,
      // Só quem RECEBEU número: chave ausente não grava nada (#3935), e `""`
      // grava nulo — contar os dois diria um número que o banco não tem.
      membros_com_whatsapp: (dados.responsaveis ?? []).filter(
        (r) => typeof r.whatsapp === "string" && r.whatsapp !== "",
      ).length,
    },
  });

  // A resposta é o ESTADO inteiro recalculado, e não um `{ ok: true }`:
  const estado = await lerEstadoDaTelaDeAviso({
    db,
    admin: createAdminClient(),
    organizationId: authz.org.orgId,
    urlPublica: env.NEXT_PUBLIC_APP_URL,
  });
  return ok(estado, { requestId });
}

/** `DELETE` — a REMOÇÃO do destinatário. Ver o cabeçalho do arquivo. */
export async function DELETE(_req: NextRequest): Promise<Response> {
  // PRIMEIRO passo, como no PUT. O acompanhamento somente-leitura não remove a
  // configuração de ninguém, e esta guarda é o que fecha a porta de suporte do …
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "config_aviso_de_caso" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  // A MESMA régua que o RPC cobra (`fn_session_mfa_proven`, via `mfaEmDivida`):
  // quem tem fator cadastrado prova o código também para REMOVER.
  if (await mfaEmDivida()) {
    return fail("mfa_required", t("Confirm two-step verification."), 403, { requestId });
  }

  // `select` depois do `delete`: sem ele o PostgREST não devolve a linha
  // removida, e o rastro de auditoria perderia o número mascarado — que é o que …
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

  const removida =
    (
      (data ?? []) as Array<{
        telefone_destino?: string | null;
        ligado?: boolean | null;
        resposta_whatsapp_habilitada?: boolean | null;
      }>
    )[0] ?? null;

  // ⚠️ O memo de 30 s da regra ainda guarda a configuração ANTIGA, e é ele que
  // responde ao ingestor a cada mensagem recebida:
  limparCacheDoNumeroInterno();

  // Linha nenhuma removida não é mutação, e sem mutação não há o que auditar —
  // a mesma régua da inscrição de push que já não existia.
  if (removida) {
    void audit({
      action: "ai.case_alert_settings_removed",
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      resourceType: "config_aviso_de_caso",
      resourceId: authz.org.orgId,
      metadata: {
        // Mascarado pela MESMA razão do PUT: `api_audit_log` é append-only e a
        // cascata de LGPD não o alcança.
        destino_mascarado: mascara(removida.telefone_destino ?? ""),
        // A decisão de pausa COMO ELA ESTAVA, e só isso: este handler não
        // escreve `ligado` em lugar nenhum, então este campo é o registro do …
        antes_ligado: Boolean(removida.ligado),
        resposta_whatsapp_habilitada: Boolean(removida.resposta_whatsapp_habilitada),
      },
    });
  }

  const db = await createClient();
  const estado = await lerEstadoDaTelaDeAviso({
    db,
    admin,
    organizationId: authz.org.orgId,
    urlPublica: env.NEXT_PUBLIC_APP_URL,
  });
  return ok(estado, { requestId });
}
