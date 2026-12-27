/**
 * GET /api/v1/voice/sessions/status — voice call pairing state of the
 * active organization.
 */
import { randomUUID } from "node:crypto";

import { withRequestId, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const user = await loadAuthUser();
  if (!user) return withRequestId(new Response(null, { status: 401 }), requestId);
  const active = await apiActiveOrganization(user, requestId);
  if (!active.ok) return active.response;
  const activeOrg = active.org;
  if (!activeOrg) return withRequestId(new Response(null, { status: 403 }), requestId);

  const supabase = await createClient();
  const { data } = await supabase
    .from("channel_sessions")
    .select("id, status, wacalls_jid, wacalls_paired_at")
    .eq("organization_id", activeOrg.orgId)
    .eq("provider", "wacalls")
    .is("archived_at", null)
    .maybeSingle();

  const row = data as {
    id: string;
    status: string;
    wacalls_jid: string | null;
    wacalls_paired_at: string | null;
  } | null;

  return ok(
    {
      configured: !!row,
      channelSessionId: row?.id ?? null,
      status: row?.status ?? null,
      paired: !!row?.wacalls_paired_at,
      jid: row?.wacalls_jid ?? null,
    },
    { requestId },
  );
}
