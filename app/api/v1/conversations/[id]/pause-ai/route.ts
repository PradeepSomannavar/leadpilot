import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/pause-ai — a person takes control and
 * automatic service stops for this conversation.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { createClient } from "@/lib/supabase/server";
import type { Conversation } from "@/lib/types/messaging";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** The same literal used by handoff: `bot_silenced_until > now()` is always true. */
const DURABLE_SILENCE = "infinity";
const REASON = "Automation paused by the agent";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const supabase = await createClient();

  // Use the REQUEST client, never admin: the `conversations_select` policy
  // applies `visibility_mode`; reading with service role here would let an agent outside …
  const { data: conversationData, error: conversationError } = await supabase
    .from("conversations")
    .select("id, contact_id, status, assigned_to_user_id, bot_silenced_until")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversationData) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const conversation = conversationData as unknown as {
    id: string;
    contact_id: string | null;
    status: string;
    assigned_to_user_id: string | null;
    bot_silenced_until: string | null;
  };

  if (conversation.status === "closed" || conversation.status === "archived") {
    return fail(
      "state_conflict",
      t("This conversation is closed — there's no automatic support to pause."),
      409,
      { requestId },
    );
  }

  let tookOver = false;

  if (conversation.assigned_to_user_id === null) {
    // Without an owner, the person pausing takes over. The RPC records the
    // assignment event in the SAME transaction and — since migration 0173 — makes silence durable.
    const { data: assigned, error: rpcError } = await supabase.rpc("fn_conversation_assign", {
      p_organization_id: org.orgId,
      p_conversation_id: id,
      p_to_user_id: user.id,
      p_reason: "claim",
      p_expected_assignee: null,
      p_enforce_expected: true,
    });
    if (rpcError) return fail("internal_error", rpcError.message, 500, { requestId });
    if (!assigned || (assigned as unknown[]).length === 0) {
      return fail("state_conflict", t("Another agent just took over this conversation."), 409, {
        requestId,
      });
    }
    tookOver = true;
  }

  // With an owner (the current user or someone else), only silence automation.
  // Do not take the conversation from its owner — pausing automation and changing ownership are distinct actions, and …
  const { data: updatedConversation, error: updateError } = await supabase
    .from("conversations")
    .update({ bot_silenced_until: DURABLE_SILENCE, last_handoff_reason: REASON })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select("id, contact_id, organization_id, status, assigned_to_user_id, bot_silenced_until")
    .maybeSingle();
  if (updateError) return fail("internal_error", updateError.message, 500, { requestId });
  if (!updatedConversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const finalConversation = updatedConversation as unknown as Conversation;

  await audit({
    action: "conversation.ai_paused",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { assumiu_ao_pausar: tookOver },
  });

  // The log shown in the UI (invariant 3: an invisible log is a dead log).
  // Only `admin` can read the audit entry above; this one appears in the conversation panel.
  await registrarTrocaDeComando({
    supabase,
    organizationId: org.orgId,
    conversationId: id,
    contactId: conversation.contact_id,
    tipo: "conversation_ai_paused",
    actor: { type: "user", id: user.id, role: org.role },
    // Canonical persisted value: translation happens on READ (`t(item.reason)`).
    // See the "vocabulario de dominio persistido" section in `lib/i18n/dicionario.ts`.
    motivo: tookOver ? "Took over the conversation and paused automatic support" : REASON,
    payload: { assumiu_ao_pausar: tookOver },
  });

  return ok({ paused: true, assumiu_ao_pausar: tookOver, conversation: finalConversation }, { requestId });
}
