/** canal-mudo-watcher — a channel that is born mute doesn't stay mute in silence. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  evaluateChannel,
  DAYS_BEFORE_NOTICE,
  MUTED_CHANNEL_KIND,
  type ChannelForEvaluation,
  type ResolutionReason,
} from "@/lib/channels/muted-channel";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap per run. Database read, no network — fits comfortably in a real installation. */
const LIMIT = 500;

/** What the notice body tells whoever opens Central. No jargon and with the way out. */
const NOTICE_BODY =
  "This channel is in test mode and has no authorized number, so the AI doesn't reply to anyone on it — messages arrive in the Inbox and get no automatic reply. In Connections, authorize the test numbers or open the channel to the public.";

const READABLE_REASON: Record<ResolutionReason, string> = {
  ganhou_numero: "the channel got an authorized number",
  saiu_do_modo_de_teste: "the channel left test mode",
  canal_arquivado: "the channel was archived",
};

interface OpenNotice {
  id: string;
  ref_id: string | null;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const now = new Date();

  // The open notices come BEFORE the connections: they are the list of what may
  // need closing, including a channel that vanished from the sweep (archived).
  const { data: openRaw, error: noticesError } = await admin
    .from("agent_inbox_items")
    .select("id, ref_id")
    .eq("kind", MUTED_CHANNEL_KIND)
    .eq("status", "open")
    .limit(LIMIT);

  if (noticesError) {
    logger.error("[canal-mudo-watcher] leitura dos avisos falhou", {
      detail: noticesError.message,
      requestId,
    });
    return fail("internal_error", noticesError.message, 500, { requestId });
  }

  const openNotices = new Map<string, OpenNotice>();
  for (const a of (openRaw ?? []) as OpenNotice[]) {
    if (a.ref_id !== null) openNotices.set(a.ref_id, a);
  }

  const { data: channelsRaw, error: channelsError } = await admin
    .from("channel_sessions")
    .select("id, organization_id, status, archived_at, last_status_change_at, metadata")
    .is("archived_at", null)
    .limit(LIMIT);

  if (channelsError) {
    logger.error("[canal-mudo-watcher] leitura das conexões falhou", {
      detail: channelsError.message,
      requestId,
    });
    return fail("internal_error", channelsError.message, 500, { requestId });
  }

  const channels = (channelsRaw ?? []) as ChannelForEvaluation[];
  let notified = 0;
  let resolved = 0;

  const resolveNotice = async (notice: OpenNotice, motivo: ResolutionReason): Promise<void> => {
    const { data } = await admin
      .from("agent_inbox_items")
      .update({
        status: "resolved",
        body: `${NOTICE_BODY}

Resolved by the system: ${READABLE_REASON[motivo]}.`,
      })
      .eq("id", notice.id)
    // The `status` filter is the lock: two simultaneous runs (cron + manual
    // curl) neither close the same notice twice nor inflate the count.
      .eq("status", "open")
      .select("id")
      .maybeSingle();
    if (data) resolved++;
  };

  for (const channel of channels) {
    const outcome = evaluateChannel(channel, now);
    const openNotice = openNotices.get(channel.id);
    openNotices.delete(channel.id);

    if (outcome.acao === "resolver") {
      if (openNotice) await resolveNotice(openNotice, outcome.motivo);
      continue;
    }
    if (outcome.acao === "aguardar" || openNotice) continue;

    const { data } = await admin
      .from("agent_inbox_items")
      .insert({
        organization_id: channel.organization_id,
        kind: MUTED_CHANNEL_KIND,
        // `warn`, not `critical`: nothing is broken, and the channel was set up
        // that way on purpose.
        severity: "warn",
        title: "This channel is in test mode — the AI doesn't reply to anyone",
        body: `${NOTICE_BODY}

It's been like this for ${outcome.diasMudo} day(s).`,
        ref_kind: "channel_session",
        ref_id: channel.id,
      })
      .select("id")
      .maybeSingle();
    if (data) notified++;
  }

  // What is left in the map is a notice whose channel didn't show up in the sweep: it was
  // archived (the filter above) or deleted. Either way it stopped being a problem.
  for (const notice of openNotices.values()) await resolveNotice(notice, "canal_arquivado");

  // A run that opened or closed nothing is NOT a mutation and doesn't take a line in
  // auditoria:
  if (notified > 0 || resolved > 0) {
    void audit({
      action: "channel.silent_channel_watcher_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { canais: channels.length, avisados: notified, resolvidos: resolved, diasAteAvisar: DAYS_BEFORE_NOTICE },
      requestId,
    });
  }

  return ok({ canais: channels.length, avisados: notified, resolvidos: resolved }, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
