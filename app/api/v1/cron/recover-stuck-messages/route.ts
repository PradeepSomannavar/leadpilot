/** GET/POST /api/v1/cron/recover-stuck-messages — issue #129. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import {
  emitirFalhaDeEntrega,
  telefoneDoEmbed,
  type EmbedDoContato,
} from "@/lib/messaging/falha-de-entrega";
import { MAX_REENVIOS, TETO_DA_ESPERA_DA_FILA_MS } from "@/lib/messaging/reenvio-desacelerado";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

/** Deadline from `CLAUDE.md` (channel section) and rule W-12. It isn't a guess: */
export const STUCK_AFTER_MS = 5 * 60 * 1000;

/** How long a message can wait before it becomes an alert. */
const FORGOTTEN_WAIT_MS = 15 * 60 * 1000;

/**
  * Deadline for `queued` messages that may have a retry scheduled. Throttled
  * resend makes up to 5 attempts (initial + `MAX_REENVIOS`), each waiting …
 */
const WAIT_WITH_RETRY_MS = (MAX_REENVIOS + 1) * TETO_DA_ESPERA_DA_FILA_MS;

/**
  * Past this, the message leaves the radar. No one moves a `queued` message out of this
  * state, so without a cap the first run after an update would flag every …
 */
const MAXIMUM_WAIT_MS = 24 * 60 * 60 * 1000;

/**
  * Fixed, without a count: deduplication matches the title, and a numbered title would open
  * a second alert when 1 became 2 while the first was still open.
 */
const WAIT_TITLE = "Messages were left waiting and didn't go out";

interface WaitingRow {
  id: string;
  organization_id: string;
  conversation_id: string;
  created_at: string;
  metadata: { queued_reason?: unknown } | null;
  channel_sessions: { status: string | null } | null;
}

/** When a message stops being a legitimate wait and deserves an alert. */
function waitDeadline(m: WaitingRow): number {
  const deadline =
    m.metadata?.queued_reason === "channel_session_not_working"
      ? FORGOTTEN_WAIT_MS
      : WAIT_WITH_RETRY_MS;
  return new Date(m.created_at).getTime() + deadline;
}

/** Per-invocation cap — the next run handles the rest. */
const SCAN_LIMIT = 500;

interface StuckMessage {
  id: string;
  organization_id: string;
  conversation_id: string;
  contact_id: string | null;
  created_at: string;
  sent_via: string;
  contacts: EmbedDoContato;
}

export interface RecoverResult {
  scanned: number;
  failed: number;
  organizations: number;
    /** Messages that were waiting on a channel that has recovered — now alerted. */
  esperando: number;
}

/** MESSAGES THAT WERE WAITING ON A CHANNEL THAT HAS RECOVERED. */
async function alertForgottenWait(
  admin: ReturnType<typeof createAdminClient>,
  now: Date,
  requestId: string,
): Promise<number> {
  const cutoff = new Date(now.getTime() - FORGOTTEN_WAIT_MS).toISOString();
  const cap = new Date(now.getTime() - MAXIMUM_WAIT_MS).toISOString();

    // Newest to oldest: when there are more rows than the limit, the newest message
    // determines whether the alert reopens.
  const { data, error } = await admin
    .from("messages")
    .select(
      "id, organization_id, conversation_id, created_at, metadata, channel_sessions:channel_session_id(status)",
    )
    .eq("direction", "outbound")
    .eq("status", "queued")
    .lt("created_at", cutoff)
    .gte("created_at", cap)
    .order("created_at", { ascending: false })
    .limit(SCAN_LIMIT);

  if (error) {
    logger.warn("[recover-stuck-messages] varredura de espera falhou", {
      error: error.message,
      requestId,
    });
    return 0;
  }

    // Only messages waiting on a channel that HAS RECOVERED. While the connection is still down,
    // waiting is correct behavior; an alert would repeat the outage warning.
  const esquecidas = ((data ?? []) as unknown as WaitingRow[]).filter(
    (m) => m.channel_sessions?.status === "WORKING" && waitDeadline(m) <= now.getTime(),
  );
  if (esquecidas.length === 0) return 0;

  const byOrganization = new Map<string, WaitingRow[]>();
  for (const m of esquecidas) {
    byOrganization.set(m.organization_id, [...(byOrganization.get(m.organization_id) ?? []), m]);
  }

  let avisadas = 0;
  for (const [orgId, linhas] of byOrganization) {
    const n = linhas.length;

        // One alert per organization: keep the same one open, and open another only for
        // a message that became stuck later (see "The alert doesn't reopen by itself").
    const { data: latest, error: readError } = await admin
      .from("agent_inbox_items")
      .select("status, created_at")
      .eq("organization_id", orgId)
      .eq("kind", "message_send_stuck")
      .eq("title", WAIT_TITLE)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (readError) {
            // Without knowing whether an alert already exists, opening one could duplicate a critical alert. The next run
            // checks again.
      logger.warn("[recover-stuck-messages] leitura do aviso de espera falhou", {
        error: readError.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }
    const expiredByLatest = Math.max(...linhas.map(waitDeadline));
    const jaCoberta = latest && new Date(latest.created_at).getTime() >= expiredByLatest;
    if (latest?.status === "open" || jaCoberta) continue;

    const { error: insErr } = await admin.from("agent_inbox_items").insert({
      organization_id: orgId,
      kind: "message_send_stuck",
      severity: "critical",
      title: WAIT_TITLE,
      body:
        `${n === 1 ? "One message follows" : `${n} mensagens seguem`} waiting to send, and the connection is already up. Open the conversation to decide what to do. Nothing was resent automatically: the text may no longer make sense after so long.`,
      ref_kind: "conversation",
      ref_id: linhas[0]?.conversation_id ?? null,
    });
    if (insErr) {
      logger.error("[recover-stuck-messages] aviso de espera esquecida falhou", {
        error: insErr.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }
    avisadas += n;
  }
  return avisadas;
}

/**
  * Kept separate from the HTTP handler so tests can exercise the RULE without building
  * a request/auth — and so the handler remains just the boundary.
 */
export async function recoverStuckMessages(
  admin: ReturnType<typeof createAdminClient>,
  now: Date,
  requestId: string,
): Promise<RecoverResult> {
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();

    // The cutoff uses `created_at`, as rule W-12 specifies — not `sent_at`,
    // which the send path rewrites.
  const { data, error } = await admin
    .from("messages")
    .select(
      "id, organization_id, conversation_id, contact_id, created_at, sent_via, contacts:contact_id(phone_number)",
    )
    .eq("direction", "outbound")
    .eq("status", "sending")
    .lt("created_at", cutoff)
    .limit(SCAN_LIMIT);

  if (error) throw new Error(`query_failed: ${error.message}`);

  const stuck = (data ?? []) as StuckMessage[];
  if (stuck.length === 0) {
        // Returning here would skip the waiting-message scan — and that's the COMMON case:
    const waiting = await alertForgottenWait(admin, now, requestId);
    return { scanned: 0, failed: 0, organizations: 0, esperando: waiting };
  }

  const byOrganization = new Map<string, StuckMessage[]>();
  for (const m of stuck) byOrganization.set(m.organization_id, [...(byOrganization.get(m.organization_id) ?? []), m]);

  const MOTIVO_DO_TIMEOUT = `Sending not confirmed within ${STUCK_AFTER_MS / 60000} min — marked as failed by recover-stuck-messages.`;
  let marked = 0;
  const organizationsWithAlert: string[] = [];

  for (const [orgId, messages] of byOrganization) {
        // `.eq("status","sending")` in the UPDATE IS the atomic claim: if sending
        // completed between SELECT and UPDATE (a real race — the ack can arrive …
    const { data: updated, error: updErr } = await admin
      .from("messages")
      .update({
        status: "failed",
        error_code: "send_timeout",
        error_message: MOTIVO_DO_TIMEOUT,
        updated_at: now.toISOString(),
      })
      .in(
        "id",
        messages.map((m) => m.id),
      )
      .eq("organization_id", orgId)
      .eq("status", "sending")
      .select("id");

    if (updErr) {
      logger.error("[recover-stuck-messages] update falhou", {
        error: updErr.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }

    const markedNow = (updated ?? []) as { id: string }[];
    const n = markedNow.length;
    if (n === 0) continue; // another run (or the ack) got there first
    marked += n;
    organizationsWithAlert.push(orgId);

        // W-12 promises the `message.failed` event. The trigger won't work: it's AFTER
        // INSERT, so changing status emits nothing.
    const byMessage = new Map(messages.map((m) => [m.id, m]));
    await Promise.all(
      markedNow.map(({ id }) => {
        const m = byMessage.get(id);
        return emitirFalhaDeEntrega(admin, {
          organizationId: orgId,
          source: "recover-stuck-messages",
          requestId,
          falha: {
            message_id: id,
            conversation_id: m?.conversation_id ?? null,
            contact_id: m?.contact_id ?? null,
            contact: telefoneDoEmbed(m?.contacts),
            sent_via: m?.sent_via ?? null,
            erro: { codigo: "send_timeout", titulo: MOTIVO_DO_TIMEOUT },
          },
        });
      }),
    );

        // One alert per org per run, not one per message: when a worker crashes,
        // the stuck item is the entire send pipeline — N identical alerts …
    const { error: inboxErr } = await admin.from("agent_inbox_items").insert({
      organization_id: orgId,
      kind: "message_send_stuck",
      severity: "critical",
      title:
        n === 1
          ? "A reply didn't reach the customer"
          : `${n} replies didn't reach the customer`,
      body:
        `They stayed more than ${STUCK_AFTER_MS / 60000} minutes waiting to send and were marked as failed. Check that the WhatsApp connection is active and the sending worker is running. Nothing was resent automatically — resending without knowing the cause risks sending the same message twice.`,
      ref_kind: "conversation",
      ref_id: messages[0]?.conversation_id ?? null,
    });
    if (inboxErr) {
            // The alert makes the failure visible; silently losing it would recreate the
            // bug this cron exists to fix.
      logger.error("[recover-stuck-messages] aviso na Central falhou", {
        error: inboxErr.message,
        organization_id: orgId,
        requestId,
      });
    }
  }

    // The other half of the same problem: `sending` dies silently, `queued`
    // waits silently. Run this even when nothing was in `sending`.
  const waiting = await alertForgottenWait(admin, now, requestId);

  return {
    scanned: stuck.length,
    failed: marked,
    organizations: organizationsWithAlert.length,
    esperando: waiting,
  };
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "let result",
  "try",
  "if (result.failed > 0 || result.esperando > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // IDLE FLOOR (#3731): without an old `sending` message, there's no stuck send to mark.
  if (await recursoOcioso("mensagem_presa")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let result: RecoverResult;
  try {
    result = await recoverStuckMessages(createAdminClient(), new Date(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[recover-stuck-messages] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to recover stuck messages.", 500, { requestId });
  }

    // A scan that marked nothing and opened no alert isn't a mutation and gets no audit row
    // (same criterion as snooze-watcher and followup-flow-worker).
  if (result.failed > 0 || result.esperando > 0) {
    void audit({
      action: "message.recover_stuck_run",
      organizationId: null,
      bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>,
      requestId,
    });
  }

  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
