/** POST /api/v1/voice/calls — starts an outbound voice call (spec §5.1). */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { requireVoiceEnabled } from "@/lib/voice/guarda";
import { resolveDialableNumber } from "@/lib/voice/numero-discavel";
import { getWacallsClient, wacallsFriendlyError, isWacallsDisconnected } from "@/lib/wacalls/client";
import { resolveWacallsSession } from "@/lib/wacalls/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ contactId: z.string().uuid() });

/**
 * The columns the panel (`VoiceCallRow`, `hooks/voice/useVoiceCallSession.ts`)
 * reads.
 */
const PANEL_COLUMNS =
  "id, contact_id, direction, peer_phone, status, end_reason, started_at, answered_at, owner_user_id, created_by";

export async function POST(req: Request): Promise<Response> {
  // Read-only administrative oversight does not call, answer,
  // end or pair: the effect belongs to the tenant, not to the observer.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "voice_calls" });
  if (!authz.ok) return authz.response;
  const { user, org: activeOrg } = authz;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", "contactId is required (uuid).", 400, { requestId });
  }

  const wacalls = getWacallsClient();
  if (!wacalls) {
    return fail("wacalls_not_configured", "Voice calls aren't set up.", 503, { requestId });
  }

  const supabase = await createClient();

  // Second gate of the same consent. It is not redundant with the pairing
  // one:
  const voiceDisabledResponse = await requireVoiceEnabled(supabase, activeOrg.orgId, {
    requestId,
    instalacaoOferece: true,
  });
  if (voiceDisabledResponse) return voiceDisabledResponse;

  const session = await resolveWacallsSession(supabase, activeOrg.orgId);
  if (!session) {
    return fail(
      "wacalls_not_paired",
      "Voice calls haven't been paired for this organization yet. Set them up in Settings › Channels.",
      409,
      { requestId },
    );
  }

  const { data: contactRaw } = await supabase
    .from("contacts")
    .select("id, phone_number, name, is_blocked, is_personal, is_anonymized")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", parsed.data.contactId)
    .maybeSingle();
  const contact = contactRaw as {
    id: string;
    phone_number: string | null;
    name: string | null;
    is_blocked: boolean | null;
    is_personal: boolean | null;
    is_anonymized: boolean | null;
  } | null;
  if (!contact) return fail("not_found", "Contact not found.", 404, { requestId });

  // WHOEVER ASKED NOT TO BE BOTHERED DOES NOT GET A CALL.
  if (contact.is_blocked) {
    return fail("forbidden", "Contact blocked support.", 403, { requestId });
  }
  // Personal contact (spec 21): nothing goes out to them, not even a call — the same refusal
  // that sending a message gives.
  if (contact.is_personal) {
    return fail("forbidden", "Contact marked as personal.", 403, { requestId });
  }
  // An anonymized contact no longer has a real phone stored, and what is left is
  // not theirs.
  if (contact.is_anonymized) {
    return fail("contact_anonymized", "An anonymized contact can't be called.", 422, {
      requestId,
    });
  }
  if (!contact.phone_number) {
    return fail("contact_without_phone", "This contact has no phone number saved.", 422, { requestId });
  }

  try {
    // The record stores the mobile number WITH the ninth digit; WhatsApp may have it
    // registered WITHOUT it.
    const destino = await resolveDialableNumber(supabase, activeOrg.orgId, contact.phone_number);
    if (destino.fonte === "cadastro") {
      logger.warn("wacalls: número discado sem confirmação do WhatsApp", {
        request_id: requestId,
        organization_id: activeOrg.orgId,
        contact_id: contact.id,
      });
    }
    const call = await wacalls.startCall(session.wacallsSessionId, user.id, destino.digitos);

    const { data: inserted, error: insertErr } = await supabase
      .from("voice_calls")
      .insert({
        organization_id: activeOrg.orgId,
        channel_session_id: session.channelSessionId,
        contact_id: contact.id,
        wacalls_call_id: call.callId,
        direction: "outbound",
        peer_phone: contact.phone_number,
        status: "starting",
        created_by: user.id,
        // Whoever dialed is already on the line: the owner is born here, and does not wait for the SSE
        // to return the `owner`.
        owner_user_id: user.id,
      })
      .select(PANEL_COLUMNS)
      .single();

    let row = inserted as ({ id: string; status: string } & Record<string, unknown>) | null;
    if (insertErr?.code === "23505") {
      // THE EVENT BRIDGE ARRIVED FIRST — and it always arrives first.
      const { data: reconciliada, error: reconcErr } = await supabase
        .from("voice_calls")
        .update({
          direction: "outbound",
          contact_id: contact.id,
          created_by: user.id,
          owner_user_id: user.id,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", activeOrg.orgId)
        .eq("wacalls_call_id", call.callId)
        .select(PANEL_COLUMNS)
        .single();
      if (reconcErr || !reconciliada) {
        throw new Error(`voice_calls reconcile: ${reconcErr?.message}`);
      }
      row = reconciliada as { id: string; status: string } & Record<string, unknown>;
    } else if (insertErr || !row) {
      throw new Error(`voice_calls insert: ${insertErr?.message}`);
    }

    void audit({
      action: "voice.call_started",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "voice_call",
      resourceId: row.id,
      requestId,
      metadata: { contact_id: contact.id, direction: "outbound" },
    });

    return ok({ ...row, callId: call.callId }, { requestId, status: 201 });
  } catch (err) {
    logger.error("wacalls: chamada outbound falhou", {
      request_id: requestId,
      organization_id: activeOrg.orgId,
      contact_id: contact.id,
      error: err instanceof Error ? err.message : String(err),
    });
    // WhatsApp socket down — see the `wacallsSemConexao` header for what
    // that IS (a passing network drop) and for what it is NOT anymore (the client …
    if (isWacallsDisconnected(err)) {
      return fail("wacalls_not_connected", wacallsFriendlyError(err), 503, {
        requestId,
        headers: { "Retry-After": "3" },
      });
    }
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}
