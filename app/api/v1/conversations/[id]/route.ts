import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET   /api/v1/conversations/[id] — single conversation (handler in ../_handler.ts)
 * PATCH /api/v1/conversations/[id] — update status and/or tags (handler in ../_handler.ts)
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { patchConversationSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { withAgentName } from "@/lib/users/com-nome-do-atendente";

import { getConversationHandler, patchConversationHandler } from "../_handler";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * The route's `[id]` is EXTERNAL INPUT — just like a body — so it passes through
 * Zod before becoming a query (doctrine: "Zod validates all external input").
 */
function isInvalidId(id: string): boolean {
  return !z.uuid().safeParse(id).success;
}

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }

  const authUser = await loadAuthUser();
  const t = (text: string) => translate(text, authUser?.idioma ?? "en");
  const activeOrganization = await apiActiveOrganization(authUser, requestId);
  if (!activeOrganization.ok) return activeOrganization.response;
  const activeOrg = activeOrganization.org;
  if (!activeOrg) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }
  if (isInvalidId(id)) {
    return fail("not_found", "Conversation not found.", 404, { requestId });
  }

  try {
    const conversation = await getConversationHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: authUser?.idioma,
      },
      id,
    );
    // Same reason as the list endpoint: the name is added at the HTTP boundary,
    // not in the handler shared by MCP. This is ONE lookup, not N.
    const [conversationWithAgentName] = await withAgentName(activeOrg.orgId, [conversation]);
    return ok(conversationWithAgentName ?? conversation, { requestId });
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, { requestId });
    }
    throw error;
  }
}

export async function PATCH(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  // spec 13 §4: writes are agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const activeOrg = authz.org;
  if (isInvalidId(id)) {
    return fail("not_found", "Conversation not found.", 404, { requestId });
  }

  let input;
  try {
    input = await validateRequest(patchConversationSchema, req);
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
    const conversation = await patchConversationHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: user.idioma,
      },
      id,
      input,
    );
    return ok(conversation, { requestId });
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, { requestId });
    }
    throw error;
  }
}
