/** GET /api/v1/conversations — inbox list (handler in ./_handler.ts). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { listConversationsQuerySchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { comNomeDoAtendente } from "@/lib/users/com-nome-do-atendente";

import { listConversationsHandler } from "./_handler";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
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

  const url = new URL(req.url);
  const qsParsed = listConversationsQuerySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    exclude_finished: url.searchParams.get("exclude_finished") === "true" ? true : undefined,
    closed_since: url.searchParams.get("closed_since") ?? undefined,
    assigned_to: url.searchParams.get("assigned_to") ?? undefined,
    // WHO OWNS the conversation (migration 0203) — the filter for the Queue and
    // Automatic tabs. Missing here is the SAME break `tag` had right after
    comando: url.searchParams.get("comando") ?? undefined,
    // `tag` was the only param the schema accepted, the hook serialized and the
    // handler implemented — and that this line did not read.
    tag: url.searchParams.getAll("tag"),
    modo: url.searchParams.get("modo") ?? undefined,
    unread: url.searchParams.get("unread") ?? undefined,
    channel_session_id: url.searchParams.get("channel_session_id") ?? undefined,
    // THE QUEUE (#3876). Same fence as the lines above: schema, hook, handler and
    // THIS read — forgetting here is invisible to every type gate and the list …
    sector_id: url.searchParams.get("sector_id") ?? undefined,
    // The "Groups" tab (Task 10) — the same break `tag`/`comando` already had
    // here:
    is_group: url.searchParams.get("is_group") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    // The `rota-le-todo-filtro-do-schema` fence demands the key: schema accepts,
    // route reads, handler filters. Forgetting here is invisible to every type gate.
    contact_id: url.searchParams.get("contact_id") ?? undefined,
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
    const { conversations, cursor, has_more } = await listConversationsHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: authUser?.idioma,
      },
      qsParsed.data,
    );
    // The name of the agent enters HERE, at the HTTP boundary, not in the handler:
    return ok(await comNomeDoAtendente(activeOrg.orgId, conversations), {
      requestId,
      meta: { cursor, has_more },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, { requestId });
    }
    throw error;
  }
}
