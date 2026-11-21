import { z } from "zod";
import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/[id]/close — fecha a conversa. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { devolverAtendimentoAoAgente, type RetomadaResultado } from "@/lib/escalacao/retomada";
import { logger } from "@/lib/logger";
import type { Actor } from "@/lib/api/handlers/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Conversation } from "@/lib/types/messaging";
import { traduzir } from "@/lib/i18n/dicionario";
import { ApiError } from "@/lib/api/types";
import { exigirControleDaConversa } from "@/lib/inbox/controle-da-conversa";
import { pedirSatisfacaoAoEncerrar } from "@/lib/atendimento/satisfacao";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * O desfecho da devolução, como a tela precisa lê-lo. `null` = ninguém pediu
 * devolução (conversa sem contato travado, ou cliente antigo da API):
 */
export type DesfechoDaDevolucao = { ok: true } | { ok: false; motivo: string };

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  let body: unknown = {};
  const text = await req.text();
  try { body = text ? JSON.parse(text) : {}; } catch { return fail("validation_failed", "Invalid body.", 422, { requestId }); }
  const parsed = z.object({
    expected_revision: z.number().int().positive().optional(),
    devolver_ao_automatico: z.boolean().optional(),
  }).safeParse(body);
  if (!parsed.success) return fail("validation_failed", "Invalid review.", 422, { requestId });
  const { id } = await ctx.params;
  const supabase = await createClient();

  // spec 13 §4: escrita é agent+ (viewer é read-only).
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const user = authz.user;

  const { data: visible, error: readError } = await supabase.from("conversations")
    .select("id, organization_id, assigned_to_user_id, service_revision").eq("id", id)
    .eq("organization_id", authz.org.orgId).maybeSingle();
  if (readError) return fail("internal_error", readError.message, 500, { requestId });
  if (!visible) return fail("not_found", t("Conversation not found."), 404, { requestId });
  try {
    await exigirControleDaConversa(supabase, {
      organization_id: authz.org.orgId, actor: { type: "user", id: user.id }, requestId,
      idioma: user.idioma,
    }, visible);
  } catch (erro) {
    if (erro instanceof ApiError) return fail(erro.code, erro.message, erro.status, { requestId });
    throw erro;
  }

  // (1) A CONFERÊNCIA DA REVISÃO, ANTES DE QUALQUER ESCRITA. Revisão obsoleta
  // não pode deixar o contato destravado nem a conversa encerrada pela metade …
  const revisaoEsperada = parsed.data.expected_revision ?? visible.service_revision;
  if (revisaoEsperada !== visible.service_revision) {
    return fail("conflict", t("The conversation changed. Refresh and try again."), 409, { requestId });
  }

  // (2) A ESCOLHA VEM ANTES DO FECHAMENTO — a ordem é o conserto do CR (#3323).
  const dono = visible.assigned_to_user_id ?? null;
  const devolucao: DesfechoDaDevolucao | null = parsed.data.devolver_ao_automatico !== true
    ? null
    : dono !== null && dono !== user.id && !roleAtLeast(authz.org.role, "manager")
      ? { ok: false, motivo: "conversa_de_outro_atendente" }
      : await devolverAntesDeFechar({
          supabase,
          conversationId: id,
          organizationId: visible.organization_id,
          actor: { type: "user", id: user.id, role: authz.org.role },
          requestId,
          expectedAssignee: dono,
        });

  // (3) E FECHA, com a MESMA revisão que o cliente mandou (ou a que foi lida
  // quando ele não mandou nenhuma).
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fn_service_status", {
    p_org: visible.organization_id, p_conversation: id, p_status: "closed",
    p_expected: revisaoEsperada,
  });
  // PT409: revisão obsoleta (migration 0514). 40001: contato trocou no meio, ou banco anterior à 0514.
  const conflito = error?.code === "PT409" || error?.code === "40001";
  if (error) return fail(conflito ? "conflict" : "internal_error",
    conflito ? t("The conversation changed. Refresh and try again.") : error.message,
    conflito ? 409 : 500, { requestId });
  const convFechada = data as unknown as Conversation;

  await audit({
    action: "conversation.closed",
    actorUserId: user.id,
    organizationId: convFechada.organization_id,
    resourceType: "conversation",
    resourceId: convFechada.id,
    requestId,
  });

  // O encerramento ACIMA é o gesto pedido e já aconteceu; a pesquisa vem depois e
  // não pode desfazê-lo nem mudar a resposta desta rota (o corpo sai idêntico ao …
  const pesquisa = await pedirSatisfacaoAoEncerrar(admin, {
    organizationId: convFechada.organization_id,
    conversationId: convFechada.id,
    contactId: convFechada.contact_id ?? null,
    channelSessionId: convFechada.channel_session_id ?? null,
  });
  if (pesquisa.pedida) {
    logger.info("[conversations.close] pesquisa de satisfação enviada", {
      conversation_id: convFechada.id,
      organization_id: convFechada.organization_id,
      pedido_id: pesquisa.pedidoId,
      requestId,
    });
  } else if (pesquisa.motivo === "falha_ao_enviar" || pesquisa.motivo === "erro") {
    logger.warn("[conversations.close] pesquisa de satisfação não saiu", {
      conversation_id: convFechada.id,
      organization_id: convFechada.organization_id,
      motivo: pesquisa.motivo,
      requestId,
    });
  }

  return ok(devolucao === null ? convFechada : { ...convFechada, devolucao }, { requestId });
}

/**
 * A devolução propriamente dita, pela função compartilhada — e a tradução do
 * desfecho para o corpo da resposta.
 */
async function devolverAntesDeFechar(deps: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  conversationId: string;
  organizationId: string;
  actor: Actor;
  requestId: string;
  expectedAssignee: string | null;
}): Promise<DesfechoDaDevolucao> {
  const resultado: RetomadaResultado = await devolverAtendimentoAoAgente(
    {
      supabase: deps.supabase,
      organizationId: deps.organizationId,
      actor: deps.actor,
      requestId: deps.requestId,
    },
    { conversationId: deps.conversationId, expectedAssignee: deps.expectedAssignee },
  );

  if (resultado.ok) return { ok: true };

  if (resultado.erro !== "contato_sempre_humano") {
    logger.error("[conversations.close] devolução ao automático falhou antes de fechar", {
      conversation_id: deps.conversationId,
      organization_id: deps.organizationId,
      erro: resultado.erro,
      detalhe: resultado.detalhe,
      requestId: deps.requestId,
    });
  }
  return { ok: false, motivo: resultado.erro };
}

