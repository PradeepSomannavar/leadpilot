/**
  * GET/POST /api/v1/cron/followup-flow-worker — Wave 4 (Task 4.2) + Wave 8
  * (Task 8.1, silence trigger).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { invalidarRetrato, recursoTemTrabalho } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSupabaseAdminClient, runFollowupTick, type FollowupJobRequest, type TickSummary } from "@/lib/followup/engine";
import { createSupabaseFollowupGateDb } from "@/lib/followup/agent-followup-gate";
import { enviarTextoFixoPendente } from "@/lib/followup/enviar-texto-fixo";
import { encerrarRoteirosVencidos } from "@/lib/followup/atendimento";
import { createSupabaseSilenceSweepDb, runSilenceSweep } from "@/lib/followup/silence-sweep";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Enqueues the followup_turn job in the existing queue (migration 0050) — consumed
  * by the handler already implemented in lib/agent-engine/agent/followup-turn.ts. */
async function enqueueJob(job: FollowupJobRequest): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin.from("job_queue").insert({
    organization_id: job.organization_id,
    contact_id: job.contact_id,
    kind: "followup_turn",
    payload: job.payload,
  });
  if (error) throw new Error(error.message);
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const deps = {
    db: createSupabaseAdminClient(admin),
    clock: () => new Date(),
    enqueueJob,
  };

    // Three of the empty queries measured in the issue live in this route:
  const [followupLigado, silencioLigado, filaLigada] = await Promise.all([
    recursoTemTrabalho("followup"),
    recursoTemTrabalho("followup_silencio"),
    recursoTemTrabalho("fila_followup"),
  ]);

    // The appointment-confirmation scan rides along with this cron, but is a DIFFERENT
    // concern:
  const confirmationSweep = await varrerConfirmacoesDePresenca(admin, requestId);

    // A tick that never ran is indistinguishable in the response from a tick with
    // nothing due — except for `recursos` at the end of the body, which explains why.
  let summary: TickSummary = { claimed: 0, advanced: 0, scheduled: 0, failed: 0, dead: 0 };
  if (followupLigado) {
    try {
      summary = await runFollowupTick(deps);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logger.error("[followup-flow-worker.cron] runFollowupTick threw", { error: detail, requestId });
      return fail("internal_error", detail, 500, { requestId });
    }
  }

    // The snapshot is valid for 30 seconds. For work CREATED OUTSIDE this process
    // (database trigger, `agent-worker` in another container), the delay is the price …
  let houveMovimento = Boolean(summary.claimed || summary.advanced || summary.scheduled);

    // Only audit ticks that CHANGED something. Auditing every tick would fill
    // `api_audit_log` — append-only with 5-year retention — with rows …
  if (
    summary.claim_falhou ||
    summary.claimed ||
    summary.advanced ||
    summary.scheduled ||
    summary.failed ||
    summary.dead
  ) {
    void audit({
      action: "followup.worker_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { ...summary },
      requestId,
    });
  }

  if (silencioLigado) {
    try {
      const sweepSummary = await runSilenceSweep({
        db: createSupabaseSilenceSweepDb(admin),
        gateDb: createSupabaseFollowupGateDb(admin),
        clock: () => new Date(),
      });
            // `skipped_cooldown` is intentionally excluded here (PR review):
      if (sweepSummary.enrolled) houveMovimento = true;
      if (sweepSummary.enrolled || sweepSummary.pointers_gated_out || sweepSummary.skipped_existing) {
        void audit({
          action: "followup.silence_sweep_run",
          organizationId: null,
          bypassedRls: true,
          metadata: { ...sweepSummary },
          requestId,
        });
      }
    } catch (err) {
            // A failing sweep NEVER aborts the tick — the response below already reflects the
            // result of `runFollowupTick`, which ran (and was audited) before this.
      const detail = err instanceof Error ? err.message : String(err);
      logger.error("[followup-flow-worker.cron] runSilenceSweep threw", { error: detail, requestId });
    }
  }

    // Overdue service workflow (0397). Audit only when there was an
    // effect — a run that closed nothing isn't a mutation.
  try {
    const expirados = await encerrarRoteirosVencidos(admin);
    if (expirados > 0) {
      void audit({
        action: "followup.roteiros_expirados",
        organizationId: null,
        bypassedRls: true,
        metadata: { expirados },
        requestId,
      });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[followup-flow-worker.cron] encerrarRoteirosVencidos threw", { error: detail, requestId });
  }

    // ponytail: an installation without `agent-worker` (HTTP clock, pure cron) has
    // no one to consume the queue.
  if (filaLigada) {
    try {
      await enviarTextoFixoPendente(admin);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logger.error("[followup-flow-worker.cron] enviarTextoFixoPendente threw", { error: detail, requestId });
    }
  }

    // After ALL work-creating steps — scan, tick, and drain —
    // one invalidation covers the entire run:
  if (houveMovimento) invalidarRetrato();

  return ok(
    {
      ...summary,
      confirmation_sweep: confirmationSweep,
            // Unambiguously says whether the run ran: a minute tick with three `false`
            // values here means "nothing enabled in this installation," not "the engine failed silently."
      recursos: { followup: followupLigado, followup_silencio: silencioLigado, fila_followup: filaLigada },
    },
    { requestId },
  );
}

/**
  * Result of the appointment-confirmation scan, returned in the
  * tick response. `ok: false` is a PARTIAL failure: the follow-up engine ran, the calendar did not.
 */
type ResultadoDaVarreduraDeConfirmacao = { ok: true; avisos: number } | { ok: false; erro: string };

/**
  * Runs `fn_appointment_confirmation_sweep` without ever throwing. Covers both
  * failure modes:
 */
async function varrerConfirmacoesDePresenca(
  admin: ReturnType<typeof createAdminClient>,
  requestId: string,
): Promise<ResultadoDaVarreduraDeConfirmacao> {
  let resultado: ResultadoDaVarreduraDeConfirmacao;
  let causa: unknown;
  try {
    const confirmation = await admin.rpc("fn_appointment_confirmation_sweep", {});
    if (confirmation.error) {
      causa = new Error(confirmation.error.message);
      resultado = { ok: false, erro: confirmation.error.message };
    } else {
      resultado = { ok: true, avisos: Number(confirmation.data) || 0 };
    }
  } catch (err) {
    causa = err;
    resultado = { ok: false, erro: err instanceof Error ? err.message : String(err) };
  }

  if (resultado.ok && resultado.avisos > 0) {
    void audit({
      action: "agenda.confirmation_sweep_run",
      organizationId: null,
      bypassedRls: true,
      requestId,
      metadata: { avisos: resultado.avisos },
    });
  }
  if (!resultado.ok) {
    logger.error("[followup-flow-worker.cron] fn_appointment_confirmation_sweep falhou", {
      error: resultado.erro,
      requestId,
    });
    avisaSentry(causa, requestId);
    void audit({
      action: "agenda.confirmation_sweep_run",
      organizationId: null,
      bypassedRls: true,
      requestId,
      metadata: { falhou: true, erro: resultado.erro },
    });
  }
  return resultado;
}

/**
  * Sentry via DYNAMIC import with `.catch`, as in
 * `app/api/v1/cron/webhook-log-retention/route.ts`:
 */
function avisaSentry(err: unknown, requestId: string): void {
  const detalhe = err instanceof Error ? err.message : String(err);
  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.captureException(err instanceof Error ? err : new Error(detalhe), {
        level: "error",
        tags: { subsystem: "agenda", varredura: "confirmation_sweep" },
        extra: { request_id: requestId },
      });
    })
    .catch(() => {
            /* Sentry is not configured: logger.error and the audit-trail row are sufficient */
    });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
