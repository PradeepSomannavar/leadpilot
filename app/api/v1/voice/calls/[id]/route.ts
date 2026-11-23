/** DELETE /api/v1/voice/calls/[id] — ends an active call (§5.3). */
import { randomUUID } from "node:crypto";

import { noContent, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";
import { podeEncerrar, resolveVoiceCall } from "@/lib/wacalls/calls";

export const dynamic = "force-dynamic";

export async function DELETE(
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

  // ONLY WHOEVER IS ON THE LINE HANGS UP.
  if (!podeEncerrar(call, user.id)) {
    return fail(
      "voice_call_not_yours",
      "This call belongs to someone else. Only whoever is on the line can end it.",
      403,
      { requestId },
    );
  }

  // A CALL THAT IS ALREADY OVER IS NOT ENDED AGAIN.
  if (call.status === "ended") {
    logger.info("voz: pedido de encerrar ligação já encerrada", {
      request_id: requestId,
      voice_call_id: id,
    });
    return noContent(requestId);
  }

  try {
    await wacalls.endCall(call.wacallsSessionId, call.wacallsCallId);
    void audit({
      action: "voice.call_ended",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "voice_call",
      resourceId: id,
      requestId,
      metadata: { contact_id: call.contactId },
    });
    return noContent(requestId);
  } catch (err) {
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}
