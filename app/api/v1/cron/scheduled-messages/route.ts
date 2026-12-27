/** THE SCHEDULED-MESSAGES CRON — forwards the ones that came due to sending. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { inactiveOrgIds } from "@/lib/organization/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  doesAuthorStillHaveAccess,
  dispatchScheduledMessage,
  isSessionConnected,
  type ScheduledMessageToSend,
} from "@/lib/scheduled-messages/send";

export const dynamic = "force-dynamic";

const BATCH = 50;
const COLUMNS = "id, organization_id, contact_id, channel_session_id, created_by_user_id, body, scheduled_at, when_disconnected";
const LOCK_S = 300;

interface DueRow extends ScheduledMessageToSend {
  scheduled_at: string;
  when_disconnected: "wait" | "cancel";
}

type Final =
  | { status: "forwarded"; message_id: string }
  | { status: "failed" | "cancelled"; reason: string };

const REASON_TO_DB: Record<string, string> = {
  envio_recusado: "send_rejected",
  erro_no_envio: "send_error",
};

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });

  const admin = createAdminClient();
  const now = new Date();
  const { data: candidatas, error } = await admin
    .from("scheduled_messages")
    .select("id, organization_id")
    .eq("status", "scheduled")
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(BATCH);
  if (error) return fail("internal_error", "Error reading the due messages.", 500, { requestId });

  const stopped = new Set(await inactiveOrgIds(admin));
  const summary = { processadas: 0, encaminhadas: 0, falhas: 0, canceladas: 0, esperando: 0 };

  const release = (id: string) => admin.from("scheduled_messages").update({ claimed_until: null }).eq("id", id);

  for (const candidate of candidatas ?? []) {
    if (stopped.has(candidate.organization_id)) continue;
    const lock = new Date(now.getTime() + LOCK_S * 1000).toISOString();
    const { data: reserved } = await admin
      .from("scheduled_messages")
      .update({ claimed_until: lock })
      .eq("id", candidate.id)
      .eq("status", "scheduled")
      .or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`)
      .select(COLUMNS);
    // The columns come from the CLAIM, not from reading the queue: an edit made between the
    // two can't go out with the old text.
    const due = (reserved?.[0] ?? null) as DueRow | null;
    if (!due) continue;
    summary.processadas++;

    let final: Final;
    if (!(await doesAuthorStillHaveAccess(admin, due))) {
      final = { status: "cancelled", reason: "no_access" };
    } else if (!(await isSessionConnected(admin, due.organization_id, due.channel_session_id))) {
      if (due.when_disconnected === "wait") {
        await release(due.id);
        summary.esperando++;
        continue;
      }
      final = { status: "cancelled", reason: "number_disconnected" };
    } else {
      const outcome = await dispatchScheduledMessage(admin, due);
      // Org stopped in the middle of sending: it doesn't write an outcome. The schedule stays as
      // it was and the route comes back to it when the org is operating again.
      if (outcome.desfecho === "org_parada") {
        await release(due.id);
        continue;
      }
      final =
        outcome.desfecho === "encaminhada"
          ? { status: "forwarded", message_id: outcome.message_id }
          : { status: "failed", reason: REASON_TO_DB[outcome.motivo] ?? outcome.motivo };
    }

    const { error: upErr } = await admin
      .from("scheduled_messages")
      .update({
        status: final.status,
        message_id: final.status === "forwarded" ? final.message_id : null,
        reason: final.status === "forwarded" ? null : final.reason,
        claimed_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", due.id)
      .eq("organization_id", due.organization_id)
      .eq("status", "scheduled");
    // Audit only when the outcome was written (cron rule: no effect, no line).
    if (!upErr) {
      if (final.status === "forwarded") summary.encaminhadas++;
      else if (final.status === "failed") summary.falhas++;
      else summary.canceladas++;

      void audit({
        action:
          final.status === "forwarded"
            ? "scheduled_message.dispatched"
            : final.status === "failed"
              ? "scheduled_message.failed"
              : "scheduled_message.cancelled",
        organizationId: due.organization_id,
        actorUserId: null,
        resourceType: "mensagens_agendadas",
        resourceId: due.id,
        requestId,
        metadata: { previsto_para: due.scheduled_at, status: final.status, ...(final.status === "forwarded" ? {} : { motivo: final.reason }) },
      });
    }
  }

  return ok(summary, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
