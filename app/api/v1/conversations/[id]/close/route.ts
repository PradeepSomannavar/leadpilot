import { z } from "zod";
import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/[id]/close — closes the conversation. */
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
import { requestSatisfactionOnClose } from "@/lib/atendimento/satisfacao";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * The return outcome, as the UI needs to read it. `null` = no return was
 * requested (conversation without a locked contact, or an older API client):
 */
export type DesfechoDaDevolucao = { ok: true } | { ok: false; motivo: string };

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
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

  // Spec 13 §4: writes require agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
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
  } catch (errorResult) {
    if (errorResult instanceof ApiError) return fail(errorResult.code, errorResult.message, errorResult.status, { requestId });
    throw errorResult;
  }

  // (1) CHECK THE REVISION BEFORE ANY WRITE. A stale revision must not leave
  // the contact unlocked or the conversation half-closed …
  const expectedRevision = parsed.data.expected_revision ?? visible.service_revision;
  if (expectedRevision !== visible.service_revision) {
    return fail("conflict", t("The conversation changed. Refresh and try again."), 409, { requestId });
  }

  // (2) MAKE THE CHOICE BEFORE CLOSING — this order fixes the CR (#3323).
  const assignee = visible.assigned_to_user_id ?? null;
  const returnOutcome: DesfechoDaDevolucao | null = parsed.data.devolver_ao_automatico !== true
    ? null
    : assignee !== null && assignee !== user.id && !roleAtLeast(authz.org.role, "manager")
      ? { ok: false, motivo: "conversa_de_outro_atendente" }
      : await returnBeforeClosing({
          supabase,
          conversationId: id,
          organizationId: visible.organization_id,
          actor: { type: "user", id: user.id, role: authz.org.role },
          requestId,
          expectedAssignee: assignee,
        });

  // (3) CLOSE using the SAME revision sent by the client (or the one read when
  // the client did not send one).
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fn_service_status", {
    p_org: visible.organization_id, p_conversation: id, p_status: "closed",
    p_expected: expectedRevision,
  });
  // PT409: stale revision (migration 0514). 40001: contact changed in the meantime, or the database predates 0514.
  const isConflict = error?.code === "PT409" || error?.code === "40001";
  if (error) return fail(isConflict ? "conflict" : "internal_error",
    isConflict ? t("The conversation changed. Refresh and try again.") : error.message,
    isConflict ? 409 : 500, { requestId });
  const closedConversation = data as unknown as Conversation;

  await audit({
    action: "conversation.closed",
    actorUserId: user.id,
    organizationId: closedConversation.organization_id,
    resourceType: "conversation",
    resourceId: closedConversation.id,
    requestId,
  });

  // The close ABOVE is the requested action and has already happened. The survey
  // comes afterward and must not undo it or change this route's response (the body remains identical to …
  const survey = await requestSatisfactionOnClose(admin, {
    organizationId: closedConversation.organization_id,
    conversationId: closedConversation.id,
    contactId: closedConversation.contact_id ?? null,
    channelSessionId: closedConversation.channel_session_id ?? null,
  });
  if (survey.pedida) {
    logger.info("[conversations.close] pesquisa de satisfação enviada", {
      conversation_id: closedConversation.id,
      organization_id: closedConversation.organization_id,
      pedido_id: survey.pedidoId,
      requestId,
    });
  } else if (survey.motivo === "falha_ao_enviar" || survey.motivo === "erro") {
    logger.warn("[conversations.close] pesquisa de satisfação não saiu", {
      conversation_id: closedConversation.id,
      organization_id: closedConversation.organization_id,
      motivo: survey.motivo,
      requestId,
    });
  }

  return ok(returnOutcome === null ? closedConversation : { ...closedConversation, devolucao: returnOutcome }, { requestId });
}

/**
 * Performs the return through the shared function and maps its outcome to the
 * response body.
 */
async function returnBeforeClosing(deps: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  conversationId: string;
  organizationId: string;
  actor: Actor;
  requestId: string;
  expectedAssignee: string | null;
}): Promise<DesfechoDaDevolucao> {
  const result: RetomadaResultado = await devolverAtendimentoAoAgente(
    {
      supabase: deps.supabase,
      organizationId: deps.organizationId,
      actor: deps.actor,
      requestId: deps.requestId,
    },
    { conversationId: deps.conversationId, expectedAssignee: deps.expectedAssignee },
  );

  if (result.ok) return { ok: true };

  if (result.erro !== "contato_sempre_humano") {
    logger.error("[conversations.close] devolução ao automático falhou antes de fechar", {
      conversation_id: deps.conversationId,
      organization_id: deps.organizationId,
      erro: result.erro,
      detalhe: result.detalhe,
      requestId: deps.requestId,
    });
  }
  return { ok: false, motivo: result.erro };
}
