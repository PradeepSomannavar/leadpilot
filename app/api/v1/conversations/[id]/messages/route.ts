/**
 * GET /api/v1/conversations/[id]/messages — message history (handler in
 * /app/api/v1/messages/_handler.ts → listMessagesHandler).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { listMessagesQuerySchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { comNomeDeQuemEnviou } from "@/lib/users/nome-de-quem-enviou";

import { listMessagesHandler } from "@/app/api/v1/messages/_handler";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id: conversationId } = await ctx.params;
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
  const activeOrganizationResult = await apiActiveOrganization(authUser, requestId);
  if (!activeOrganizationResult.ok) return activeOrganizationResult.response;
  const activeOrg = activeOrganizationResult.org;
  if (!activeOrg) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }

  const url = new URL(req.url);
  const qsParsed = listMessagesQuerySchema.safeParse({
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!qsParsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: qsParsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  try {
    const { messages, cursor, has_more } = await listMessagesHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: authUser?.idioma,
      },
      conversationId,
      qsParsed.data,
    );
    // #4031 — Include the name of the team member who sent each message in the payload.
    const messagesWithSenderName = await comNomeDeQuemEnviou(messages, activeOrg.orgId);
    return ok(messagesWithSenderName, { requestId, meta: { cursor, has_more } });
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, { requestId });
    }
    throw error;
  }
}
