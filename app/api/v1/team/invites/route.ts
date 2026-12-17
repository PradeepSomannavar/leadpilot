/** GET /api/v1/team/invites — invites of the active organization (migration 0238). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import {
  isInvitationOpen,
  acceptanceLink,
  invitationStatus,
  type TeamInvitation,
} from "@/lib/team/invitations";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "team" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data: rows, error } = await supabase
    .from("team_invites")
    .select(
      "id, organization_id, email, role, interface_settings, invited_by, inviter_name, email_dispatched, created_at, last_sent_at, resend_count, expires_at, accepted_at, revoked_at",
    )
    .eq("organization_id", activeOrg.orgId)
    .order("created_at", { ascending: false });

  if (error) return fail("internal_error", error.message, 500, { requestId });

  const now = Date.now();
  const invites = ((rows ?? []) as TeamInvitation[]).map((row) => {
    const status = invitationStatus(row, now);
    return {
      ...row,
      status,
      accept_url: isInvitationOpen(row, now) ? acceptanceLink(row) : null,
    };
  });

  return ok(invites, { requestId });
}
