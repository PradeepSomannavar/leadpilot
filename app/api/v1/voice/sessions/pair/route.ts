/**
 * POST /api/v1/voice/sessions/pair — starts (or restarts) the organization's
 * WhatsApp voice call pairing.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { requireVoiceEnabled } from "@/lib/voice/guarda";
import {
  getWacallsClient,
  wacallsFriendlyError,
  type WacallsClient,
  type WacallsSessionInfo,
} from "@/lib/wacalls/client";
import { voiceSessionName } from "@/lib/wacalls/nome-da-sessao";

export const dynamic = "force-dynamic";

/**
 * The body has no fields: `prepare_only`, from the previous version, left together
 * with the step it served.
 */
const PairingSchema = z.object({});

/** Deletes the session that never paired, tolerating that WaCalls no longer knows it: */
/** WaCalls counts a session with a JID as paired even when `paired` has not come up yet. */
function pairedInWacalls(session: WacallsSessionInfo): boolean {
  return session.paired || !!session.jid;
}

async function discardUnpairedSession(wacalls: WacallsClient, sessionId: string): Promise<void> {
  try {
    await wacalls.deleteSession(sessionId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.startsWith("wacalls_404")) throw err;
  }
}

export async function POST(request: Request): Promise<Response> {
  // Read-only administrative oversight does not call, answer,
  // end or pair: the effect belongs to the tenant, not to the observer.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const { user, org: activeOrg } = authz;

  try {
    const text = await request.text();
    const body = PairingSchema.safeParse(text ? JSON.parse(text) : {});
    if (!body.success) {
      return fail("invalid_request", "Invalid pairing options.", 400, { requestId });
    }
  } catch {
    return fail("invalid_request", "Invalid request body.", 400, { requestId });
  }

  const wacalls = getWacallsClient();
  if (!wacalls) {
    return fail(
      "wacalls_not_configured",
      "Set the voice service's address and credential: WACALLS_API_BASE_URL and WACALLS_API_TOKEN.",
      503,
      { requestId },
    );
  }

  const supabase = await createClient();

  // ⚠️ CONSENT IS REQUIRED HERE, and this is the right place: pairing is the act
  // that CREATES the exposure — from it on there is a second linked device …
  const voiceDisabledResponse = await requireVoiceEnabled(supabase, activeOrg.orgId, {
    requestId,
    instalacaoOferece: true,
  });
  if (voiceDisabledResponse) return voiceDisabledResponse;

  const { data: existingRaw } = await supabase
    .from("channel_sessions")
    .select("id, wacalls_session_id, wacalls_paired_at")
    .eq("organization_id", activeOrg.orgId)
    .eq("provider", "wacalls")
    .is("archived_at", null)
    .maybeSingle();
  const existing = existingRaw as {
    id: string;
    wacalls_session_id: string | null;
    wacalls_paired_at: string | null;
  } | null;

  if (existing?.wacalls_paired_at) {
    // Re-pairing over a linked device is exactly the `/pair` this file
    // exists not to call.
    return alreadyPaired(requestId);
  }

  const sessionName = voiceSessionName(activeOrg.orgId);
  // The session created in THIS request, while the database does not know it yet.
  let createdUnrecorded: string | null = null;

  try {
    let channelSessionId = existing?.id ?? null;

    // A failure here is 502 and NOTHING is deleted: without knowing WaCalls' state, deleting
    // may log out a linked device.
    const noWacalls = await wacalls.listSessions();

    const pairedSession = noWacalls.find(
      (s) =>
        pairedInWacalls(s) &&
        (s.id === existing?.wacalls_session_id || s.name === sessionName),
    );
    if (pairedSession) {
      // The database was behind. It saves what WaCalls already knows and returns 409 —
      // the UI reloads the state and starts saying "paired".
      const nowIso = new Date().toISOString();
      const vinculo = {
        wacalls_session_id: pairedSession.id,
        wacalls_paired_at: nowIso,
        wacalls_jid: pairedSession.jid || null,
        status: "WORKING",
        last_status_change_at: nowIso,
      };
      const { error: recErr } = channelSessionId
        ? await supabase
            .from("channel_sessions")
            .update(vinculo)
            .eq("id", channelSessionId)
            .eq("organization_id", activeOrg.orgId)
        : await supabase.from("channel_sessions").insert({
            organization_id: activeOrg.orgId,
            provider: "wacalls",
            webhook_secret_encrypted: Buffer.from([0]),
            ...vinculo,
          });
      if (recErr) throw new Error(`channel_sessions reconcile: ${recErr.message}`);
      logger.warn("wacalls: pareamento pedido para sessão já pareada no serviço de voz", {
        request_id: requestId,
        organization_id: activeOrg.orgId,
      });
      return alreadyPaired(requestId);
    }

    const discarded: string[] = [];
    for (const s of noWacalls) {
      const isOurs = s.id === existing?.wacalls_session_id || s.name === sessionName;
      if (!isOurs) continue;
      await discardUnpairedSession(wacalls, s.id);
      discarded.push(s.id);
    }

    const created = await wacalls.createSession(sessionName);
    const wacallsSessionId = created.id;
    createdUnrecorded = wacallsSessionId;

    if (channelSessionId) {
      const { error: updErr } = await supabase
        .from("channel_sessions")
        .update({ wacalls_session_id: wacallsSessionId, status: "STARTING" })
        .eq("id", channelSessionId)
        .eq("organization_id", activeOrg.orgId);
      if (updErr) throw new Error(`channel_sessions update: ${updErr.message}`);
    } else {
      // webhook_path_token/webhook_secret_encrypted are NOT NULL in the table
      // but make no sense for this provider — WaCalls pushes state …
      const { data: inserted, error: insertErr } = await supabase
        .from("channel_sessions")
        .insert({
          organization_id: activeOrg.orgId,
          provider: "wacalls",
          wacalls_session_id: wacallsSessionId,
          status: "STARTING",
          webhook_secret_encrypted: Buffer.from([0]),
        })
        .select("id")
        .single();
      if (insertErr || !inserted)
        throw new Error(`channel_sessions insert: ${insertErr?.message}`);
      channelSessionId = (inserted as { id: string }).id;
    }
    createdUnrecorded = null;

    void audit({
      action: "voice.session_pair_started",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "channel_session",
      resourceId: channelSessionId,
      requestId,
      metadata: { wacalls_session_id: wacallsSessionId, descartadas: discarded },
    });

    return ok({ channelSessionId, wacallsSessionId }, { requestId });
  } catch (err) {
    logger.error("wacalls: pareamento falhou", {
      request_id: requestId,
      organization_id: activeOrg.orgId,
      error: err instanceof Error ? err.message : String(err),
    });
    if (createdUnrecorded) {
      // A newly created session, with no QR read yet (the response did not even reach the UI):
      // deleting it logs nobody out.
      await discardUnpairedSession(wacalls, createdUnrecorded).catch((undoError: unknown) => {
        logger.error("wacalls: sessão criada sem registro não pôde ser desfeita", {
          request_id: requestId,
          organization_id: activeOrg.orgId,
          error: undoError instanceof Error ? undoError.message : String(undoError),
        });
      });
    }
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}

function alreadyPaired(requestId: string): Response {
  return fail(
    "voice_already_paired",
    "Voice calling is already paired. Disconnect the number before pairing another.",
    409,
    { requestId },
  );
}
