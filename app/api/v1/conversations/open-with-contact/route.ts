import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/open-with-contact */
import { type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import { openConversationWithContactSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { takeOverConversationWithEffects } from "@/lib/inbox/take-over-conversation";

export const dynamic = "force-dynamic";

/** #3479 — THE CONVERSATION "START CONVERSATION" OPENS IS BORN FROM WHOEVER CLICKED. */
async function claimConversationIfFree(p: {
  supabase: SupabaseClient;
  organizationId: string;
  conversationId: string;
  userId: string;
  role?: string;
  requestId: string;
}): Promise<boolean> {
  try {
    const { conversation, error } = await takeOverConversationWithEffects(p.supabase, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      actor: { type: "user", id: p.userId, role: p.role },
      requestId: p.requestId,
    });
    if (error) throw error;
    // Zero rows = the conversation already had an owner. That is the normal path
    // for someone opening a conversation that already belongs to someone else: nothing to do, nothing to say.
    return conversation !== null;
  } catch (error) {
    console.error(
      "[conversations.open-with-contact] não foi possível assumir a conversa livre",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // Browser session OR server token: this is the step before sending, and
  // whoever sends by token needs to resolve the conversation by phone.
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "conversations",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  // Route that accepts Bearer (PUBLIC_PATHS): without upstream throttling, what
  // is not counted here is not counted anywhere — same ceiling as the …
  const writeLimit = await tokenWriteLimit(authz, "conversations.open", requestId);
  if (writeLimit) return writeLimit;
  // The token branch carries no user language: fall back to the product default.
  const t = (text: string) => translate(text, authz.idioma ?? IDIOMA_PADRAO);

  let input;
  try {
    input = await validateRequest(openConversationWithContactSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  try {
    const admin = createAdminClient();
    const result = await openSharedContactConversation(admin, authz.organizationId, input);
    // #3479: the conversation the click opened is born from whoever clicked.
    if (authz.via === "session" && authz.actor.type === "user") {
      await claimConversationIfFree({
        supabase: authz.supabase,
        organizationId: authz.organizationId,
        conversationId: result.conversation_id,
        userId: authz.actor.id,
        role: authz.actor.role,
        requestId,
      });
    }
    return ok(result, { requestId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "open_failed";
    if (message === "contact_not_found") {
      return fail("not_found", t("Contact not found."), 404, { requestId });
    }
    if (message === "session_not_found") {
      return fail("not_found", t("Channel session not found."), 404, { requestId });
    }
    // #3483: the channel the screen chose exists but cannot be used to open —
    // turned off by the operator or down.
    if (message === "session_unavailable") {
      return fail(
        "state_conflict",
        t("This channel is turned off or down. Reactivate the connection or choose another channel."),
        409,
        { requestId },
      );
    }
    if (message === "invalid_phone") {
      return fail("validation_error", t("Invalid phone number."), 422, { requestId });
    }
    if (message === "contact_personal") {
      return fail("forbidden", t("Contact marked as personal."), 403, { requestId });
    }
    return fail("internal_error", message, 500, { requestId });
  }
}
