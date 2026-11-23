/** POST /api/v1/voice/calls/[id]/accept — answers an incoming call (§5.2). */
import { randomUUID } from "node:crypto";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";
import { resolveVoiceCall } from "@/lib/wacalls/calls";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  // Read-only administrative oversight does not call, answer,
  // end or pair: the effect belongs to the tenant, not to the observer.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await params;

  const authz = await requireRole("agent", { requestId, resource: "voice_calls" });
  if (!authz.ok) return authz.response;
  const { user, org: activeOrg } = authz;

  const wacalls = getWacallsClient();
  if (!wacalls) return fail("wacalls_not_configured", "Voice calls aren't set up.", 503, { requestId });

  const supabase = await createClient();
  const call = await resolveVoiceCall(supabase, activeOrg.orgId, id);
  if (!call) return fail("not_found", "Call not found.", 404, { requestId });

  // Already connected WITH THIS PERSON on the line: answering again is the same outcome,
  // and replying success is honest.
  if (call.status === "connected" && call.ownerUserId === user.id) {
    return ok({ id, status: "connected" }, { requestId });
  }
  if (call.ownerUserId && call.ownerUserId !== user.id) {
    return fail("voice_call_taken", "Someone else already answered this call.", 409, { requestId });
  }

  try {
    await wacalls.acceptCall(call.wacallsSessionId, call.wacallsCallId, user.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // 409 STOPS BECOMING SUCCESS.
    if (msg.includes("409") || msg.includes("already")) {
      return fail("voice_call_taken", "Someone else already answered this call.", 409, { requestId });
    }
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }

  // Whoever answered signs — before responding, and without waiting for the SSE: it is this
  // `owner_user_id` that decides whose panel it is and who can hang up.
  await supabase
    .from("voice_calls")
    .update({ owner_user_id: user.id })
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .is("owner_user_id", null);

  void audit({
    action: "voice.call_accepted",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "voice_call",
    resourceId: id,
    requestId,
    metadata: { contact_id: call.contactId },
  });

  return ok({ id, status: "connected" }, { requestId });
}
