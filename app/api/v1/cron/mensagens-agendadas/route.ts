/** THE SCHEDULED-MESSAGES CRON — forwards the ones that came due to sending. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  doesAuthorStillHaveAccess,
  dispatchScheduledMessage,
  isSessionConnected,
  type ScheduledMessageToSend,
} from "@/lib/agendamento-mensagem/envio";

export const dynamic = "force-dynamic";

const BATCH = 50;
const COLUMNS = "id, organization_id, contact_id, channel_session_id, created_by_user_id, body, scheduled_at, se_desconectado";
const LOCK_S = 300;

interface DueRow extends ScheduledMessageToSend {
  scheduled_at: string;
  se_desconectado: "esperar" | "cancelar";
}

type Final =
  | { status: "encaminhada"; message_id: string }
  | { status: "falhou" | "cancelada"; motivo: string };

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });

  const admin = createAdminClient();
  const now = new Date();
  const { data: candidatas, error } = await admin
    .from("mensagens_agendadas")
    .select("id, organization_id")
    .eq("status", "agendada")
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(BATCH);
  if (error) return fail("internal_error", "Error reading the due messages.", 500, { requestId });

  const stopped = new Set(await idsDeOrgsParadas(admin));
  const summary = { processadas: 0, encaminhadas: 0, falhas: 0, canceladas: 0, esperando: 0 };

  const release = (id: string) => admin.from("mensagens_agendadas").update({ claimed_until: null }).eq("id", id);

  for (const candidate of candidatas ?? []) {
    if (stopped.has(candidate.organization_id)) continue;
    const lock = new Date(now.getTime() + LOCK_S * 1000).toISOString();
    const { data: reserved } = await admin
      .from("mensagens_agendadas")
      .update({ claimed_until: lock })
      .eq("id", candidate.id)
      .eq("status", "agendada")
      .or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`)
      .select(COLUMNS);
    // The columns come from the CLAIM, not from reading the queue: an edit made between the
    // two can't go out with the old text.
    const due = (reserved?.[0] ?? null) as DueRow | null;
    if (!due) continue;
    summary.processadas++;

    let final: Final;
    if (!(await doesAuthorStillHaveAccess(admin, due))) {
      final = { status: "cancelada", motivo: "sem_acesso" };
    } else if (!(await isSessionConnected(admin, due.organization_id, due.channel_session_id))) {
      if (due.se_desconectado === "esperar") {
        await release(due.id);
        summary.esperando++;
        continue;
      }
      final = { status: "cancelada", motivo: "numero_desconectado" };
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
          ? { status: "encaminhada", message_id: outcome.message_id }
          : { status: "falhou", motivo: outcome.motivo };
    }

    const { error: upErr } = await admin
      .from("mensagens_agendadas")
      .update({
        status: final.status,
        message_id: final.status === "encaminhada" ? final.message_id : null,
        motivo: final.status === "encaminhada" ? null : final.motivo,
        claimed_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", due.id)
      .eq("organization_id", due.organization_id)
      .eq("status", "agendada");
    // Audit only when the outcome was written (cron rule: no effect, no line).
    if (!upErr) {
      if (final.status === "encaminhada") summary.encaminhadas++;
      else if (final.status === "falhou") summary.falhas++;
      else summary.canceladas++;

      void audit({
        action:
          final.status === "encaminhada"
            ? "scheduled_message.dispatched"
            : final.status === "falhou"
              ? "scheduled_message.failed"
              : "scheduled_message.cancelled",
        organizationId: due.organization_id,
        actorUserId: null,
        resourceType: "mensagens_agendadas",
        resourceId: due.id,
        requestId,
        metadata: { previsto_para: due.scheduled_at, status: final.status, ...(final.status === "encaminhada" ? {} : { motivo: final.motivo }) },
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
