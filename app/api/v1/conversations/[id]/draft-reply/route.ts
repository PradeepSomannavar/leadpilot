import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { requestTurnDeps } from "@/lib/agent-engine/agent/request-deps";
import { generateReplyDraft } from "@/lib/agent-engine/agent/reply-drafts";
import { listarSugestoesDaConversa } from "@/lib/agent-engine/agent/sugestoes-da-conversa";
import { motivoDaFalha } from "@/lib/agent-engine/agent/sugestao-de-resposta";
import { logger } from "@/lib/logger";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };
async function loadContext(ctx: RouteContext, requestId: string) {
  const auth = await requireRole("agent", { requestId, resource: "conversations" });
  if (!auth.ok) return { response: auth.response } as const;
  const t = (text: string) => traduzir(text, auth.user.idioma);
  const { id } = await ctx.params;
  const db = await createClient();
  const { data: conversation } = await db
    .from("conversations")
    .select("id,contact_id,channel_session_id")
    .eq("organization_id", auth.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!conversation)
    return { response: fail("not_found", t("Conversation not found."), 404, { requestId }) } as const;
  return { auth, conversation, t } as const;
}
export async function GET(_req: NextRequest, ctx: RouteContext) {
  const requestId = randomUUID(),
    c = await loadContext(ctx, requestId);
  if ("response" in c) return c.response;
  const suggestions = await listarSugestoesDaConversa(
    getRequestPool(),
    c.auth.org.orgId,
    c.conversation.id,
  );
  return ok({ drafts: suggestions }, { requestId });
}
export async function POST(_req: NextRequest, ctx: RouteContext) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID(),
    c = await loadContext(ctx, requestId);
  if ("response" in c) return c.response;
  const {
    contact_id: contactId,
    channel_session_id: channelId,
    id: conversationId,
  } = c.conversation;
  if (!contactId || !channelId)
    return fail("unprocessable", c.t("Conversation has no contact/channel."), 422, { requestId });
  try {
    const draft = await generateReplyDraft(getRequestPool(), requestTurnDeps(), {
      organizationId: c.auth.org.orgId,
      conversationId,
      contactId,
      channelId,
    });
    void audit({
      action: "ai_reply.generated",
      actorUserId: c.auth.user.id,
      organizationId: c.auth.org.orgId,
      resourceType: "conversation",
      resourceId: conversationId,
      requestId,
    });
    return ok(
      { draft: draft.original_body ?? "", draft_id: draft.id, status: draft.status },
      { requestId },
    );
  } catch (error) {
    const failureReason = motivoDaFalha(error);
    // This `catch` used to have NO NAME, and the cause died here. Logging is
    // half of the fix:
    logger.error("[draft-reply] não foi possível gerar a sugestão", {
      requestId,
      organizationId: c.auth.org.orgId,
      conversationId,
      motivo: failureReason.codigo,
      erro: error instanceof Error ? error.message : String(error),
    });
    return fail(failureReason.codigo, c.t(failureReason.texto), 422, { requestId });
  }
}
