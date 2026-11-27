/** POST /api/v1/voice/calls/[id]/reject — declines an incoming call (§5.2). */
import { randomUUID } from "node:crypto";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";
import { resolveVoiceCall } from "@/lib/wacalls/calls";
import { recusarChamadaSip } from "@/lib/voip/recusar-chamada-sip";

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

  const supabase = await createClient();

  const { data: row } = await supabase
    .from("voice_calls")
    .select("provider, contact_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!row) return fail("not_found", "Call not found.", 404, { requestId });

  if ((row as { provider: string }).provider === "sip") {
    let result;
    try {
      result = await recusarChamadaSip(supabase, activeOrg.orgId, id, new Date());
    } catch (err) {
      return fail("internal_error", err instanceof Error ? err.message : "recusa_falhou", 500, { requestId });
    }
    if (result === "nao_encontrada") return fail("not_found", "Call not found.", 404, { requestId });
    if (result === "ja_atendida") {
      return fail("state_conflict", "The call has already been answered and can no longer be declined.", 409, { requestId });
    }
    // `ja_encerrada` is success: whoever clicked wanted the call off the screen, and it is.
    if (result === "recusada") {
      void audit({
        action: "voice.call_rejected",
        actorUserId: user.id,
        organizationId: activeOrg.orgId,
        resourceType: "voice_call",
        resourceId: id,
        requestId,
        metadata: { contact_id: (row as { contact_id: string | null }).contact_id, provider: "sip" },
      });
    }
    return ok({ id, status: "ended" }, { requestId });
  }

  const wacalls = getWacallsClient();
  if (!wacalls) return fail("wacalls_not_configured", "Voice calls aren't set up.", 503, { requestId });

  const call = await resolveVoiceCall(supabase, activeOrg.orgId, id);
  if (!call) return fail("not_found", "Call not found.", 404, { requestId });

  try {
    await wacalls.rejectCall(call.wacallsSessionId, call.wacallsCallId);
    void audit({
      action: "voice.call_rejected",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "voice_call",
      resourceId: id,
      requestId,
      metadata: { contact_id: call.contactId },
    });
    return ok({ id, status: "ended" }, { requestId });
  } catch (err) {
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}
