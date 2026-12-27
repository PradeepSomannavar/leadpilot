import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/[id]/claim — an agent claims the conversation. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { takeOverConversationWithEffects } from "@/lib/inbox/take-over-conversation";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { claimConversationSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  // Spec 13 §4: writes require agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const user = authz.user;

  let input;
  try {
    input = await validateRequest(claimConversationSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  const { conversation, error } = await takeOverConversationWithEffects(supabase, {
    organizationId: authz.org.orgId,
    conversationId: id,
    actor: { type: "user", id: user.id, role: authz.org.role },
    requestId,
    expectedAssignee: input.expected_assignee,
  });
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!conversation) return fail("state_conflict", t("Another agent already took it."), 409, { requestId });

  return ok(conversation, { requestId });
}
