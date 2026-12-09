/** POST /api/v1/attendants/presence — the EMITTER of the presence signal. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { PRESENCE_EXPIRY_SECONDS } from "@/lib/customer-service/presenca";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** The two columns this route is allowed to inspect. */
const SELECT_COLS = "user_id, last_heartbeat_at";

export async function POST(_req: NextRequest): Promise<Response> {
  // A support session (impersonation) does not emit presence: the person in front of the
  // screen is not the attendant, and marking them present would make support impersonation create …
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "attendant_availability" });
  if (!authz.ok) return authz.response;
  const { user: authUser, org: activeOrg } = authz;

  const now = new Date();
  const supabase = await createClient();

  // Read BEFORE so we know whether this is the first heartbeat: PostgREST's `upsert`
  // returns the row but does not say whether it was just created.
  const { data: previousRow } = await supabase
    .from("attendant_availability")
    .select("user_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("user_id", authUser.id)
    .maybeSingle();
  const firstHeartbeat = previousRow === null;

  const { data, error } = await supabase
    .from("attendant_availability")
    .upsert(
      {
        organization_id: activeOrg.orgId,
        user_id: authUser.id,
        last_heartbeat_at: now.toISOString(),
      },
      { onConflict: "organization_id,user_id" },
    )
    .select(SELECT_COLS)
    .single();

  if (error) return fail("internal_error", error.message, 500, { requestId });

  if (firstHeartbeat) {
    void audit({
      action: "attendant.presence_started",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "attendant_availability",
      resourceId: authUser.id,
      requestId,
      metadata: { last_heartbeat_at: data.last_heartbeat_at },
    });
  }

  // The response says what was recorded and until when it is valid — and nothing about
  // availability:
  return ok(
    {
      user_id: data.user_id,
      last_heartbeat_at: data.last_heartbeat_at,
      present: true,
      presence_expires_at: new Date(
        now.getTime() + PRESENCE_EXPIRY_SECONDS * 1000,
      ).toISOString(),
    },
    { requestId },
  );
}
