/**
 * POST /api/v1/voice/calls/[id]/webrtc — pure SDP relay between the browser
 * and WaCalls (spec §4.1).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";
import { podeEncerrar, resolveVoiceCall } from "@/lib/wacalls/calls";

export const dynamic = "force-dynamic";

/**
 * `aba` is a random identifier per browser tab (`sessionStorage`),
 * with no personal data.
 */
const bodySchema = z.object({
  sdpOffer: z.string().min(1),
  aba: z.string().uuid().optional(),
});

export async function POST(
  req: Request,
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

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("invalid_body", "sdpOffer is required.", 400, { requestId });

  const wacalls = getWacallsClient();
  if (!wacalls) return fail("wacalls_not_configured", "Voice calls aren't set up.", 503, { requestId });

  const supabase = await createClient();
  const call = await resolveVoiceCall(supabase, activeOrg.orgId, id);
  if (!call) return fail("not_found", "Call not found.", 404, { requestId });

  // Exchanging SDP is OPENING THIS CALL'S AUDIO to a browser. The same rule
  // of who can hang up applies, and for a stronger reason:
  if (!podeEncerrar(call, user.id)) {
    return fail(
      "voice_call_not_yours",
      "This call belongs to someone else.",
      403,
      { requestId },
    );
  }

  try {
    const { sdpAnswer } = await wacalls.exchangeWebrtc(
      call.wacallsSessionId,
      call.wacallsCallId,
      parsed.data.sdpOffer,
    );
    void audit({
      action: "voice.call_media_attached",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "voice_call",
      resourceId: id,
      requestId,
      metadata: { contact_id: call.contactId, aba: parsed.data.aba ?? null },
    });
    return ok({ sdpAnswer }, { requestId });
  } catch (err) {
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}
