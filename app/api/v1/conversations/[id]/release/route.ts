import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/release — the agent releases the conversation
 * they took over. Status returns to 'open' and assignee is cleared.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import type { Conversation } from "@/lib/types/messaging";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  // Spec 13 §4: writes require agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const user = authz.user;

  const { data, error } = await supabase.rpc("fn_conversation_assign", {
    p_organization_id: authz.org.orgId,
    p_conversation_id: id,
    // Release returns to the queue. The function accepts null (generated types do not expose arg nullability).
    p_to_user_id: null as unknown as string,
    p_reason: "release",
    p_expected_assignee: user.id,
    p_enforce_expected: true,
  });

  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }
  const row = data?.[0];
  if (!row) {
    return fail("state_conflict", t("You're not assigned to this conversation."), 409, { requestId });
  }

  const conversation = row as unknown as Conversation;

  await audit({
    action: "conversation.released",
    actorUserId: user.id,
    organizationId: conversation.organization_id,
    resourceType: "conversation",
    resourceId: conversation.id,
    requestId,
  });

  // Releasing has returned control to automation since 0173 (the RPC clears
  // `bot_silenced_until`), so the timeline entry is not decoration:
  await registrarTrocaDeComando({
    supabase,
    organizationId: conversation.organization_id,
    conversationId: conversation.id,
    contactId: conversation.contact_id,
    tipo: "conversation_released",
    actor: { type: "user", id: user.id, role: authz.org.role },
    // Canonical persisted value: translation happens on READ (`t(item.reason)`).
    // See the "vocabulario de dominio persistido" section in `lib/i18n/dicionario.ts`.
    motivo: "Released the conversation back to the queue",
  });

  return ok(conversation, { requestId });
}
