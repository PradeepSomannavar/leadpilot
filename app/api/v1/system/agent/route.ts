/** POST /api/v1/system/agent — the host agent's SINGLE endpoint. */
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { CHANGELOG_MAX_BYTES } from "@/lib/system/changelog";
import { canTransition, type RunStatus } from "@/lib/system/update-run";
import { logger } from "@/lib/logger";
import { runtimeConfirmationSchema, supportsForcedUpdate } from "@/lib/system/runtime-identity";

export const dynamic = "force-dynamic";

const heartbeat = z.object({
  kind: z.literal("heartbeat"),
  // Only agent code that consumes the boolean advertises this capability.
  supports_forced_update: z.boolean().optional().default(false),
  current_version: z.string().max(64),
  current_sha: z.string().max(64),
  off_release: z.boolean(),
  latest_version: z.string().max(64),
  // "could not compare" ≠ "nothing new". Optional with a default:
  compare_failed: z.boolean().optional().default(false),
  // "no tag announced" ≠ "no tag was ever published" — the same doubt as the
  // field above, but to distinguish "ahead of the last published release" from an
  // unknown release line.
  has_known_release: z.boolean().optional().default(true),
  changelog: z.string().max(CHANGELOG_MAX_BYTES),
  runtime_confirmation: runtimeConfirmationSchema.nullable().optional(),
});

const runProgress = z.object({
  kind: z.literal("run_progress"),
  run_id: z.string().uuid(),
  step: z.enum(["backup", "codigo", "banco"]),
});

const runResult = z.object({
  kind: z.literal("run_result"),
  run_id: z.string().uuid(),
  status: z.enum(["success", "failed", "failed_rolled_back"]),
  log_tail: z.string().max(16_000),
  // What the database round reported about itself: whether the system was busy, how many
  // retries it took, and which pass it closed in.
  disputa_de_banco: z.boolean().optional(),
  retentativas_do_banco: z.number().int().min(0).optional(),
  passada_do_banco: z.number().int().min(1).optional(),
});

/** A volta que ninguém pediu (#2757). */
const rollback = z.object({
  kind: z.literal("rollback"),
  returned_to: z.string().min(1).max(64),
  failed_version: z.string().min(1).max(64),
  ok: z.boolean().optional(),
  reason: z.string().max(2_000),
});

const body = z.discriminatedUnion("kind", [heartbeat, runProgress, runResult, rollback]);

/** As três colunas da rodada do banco, numa escrita própria e best-effort. */
async function saveDatabaseRound(
  db: ReturnType<typeof createAdminClient>,
  payload: {
    run_id: string;
    disputa_de_banco?: boolean;
    retentativas_do_banco?: number;
    passada_do_banco?: number;
  },
): Promise<void> {
  const measured =
    payload.disputa_de_banco !== undefined ||
    payload.retentativas_do_banco !== undefined ||
    payload.passada_do_banco !== undefined;
  if (!measured) return;

  const { error } = await db
    .from("system_update_runs")
    .update({
      disputa_de_banco: payload.disputa_de_banco ?? null,
      retentativas_do_banco: payload.retentativas_do_banco ?? null,
      passada_do_banco: payload.passada_do_banco ?? null,
    })
    .eq("id", payload.run_id);

  if (error) {
    logger.warn("[system/agent] a rodada do banco não foi gravada — o run fecha assim mesmo", {
      error: error.message,
      runId: payload.run_id,
    });
  }
}

function secretMatches(provided: string): boolean {
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  return accepted.some((expected) => {
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    // timingSafeEqual THROWS when lengths differ — the short circuit here
    // prevents a wrong-sized secret from becoming 500 instead of 401.
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const provided = bearer || (req.headers.get("x-cron-secret")?.trim() ?? "");
  if (!provided || !secretMatches(provided)) {
    return fail("unauthorized", "Invalid credential.", 401);
  }

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Invalid body.", 422, { details: parsed.error.flatten() });
  }

  const db = createAdminClient();
  const payload = parsed.data;

  if (payload.kind === "heartbeat") {
    const receivedAt = new Date().toISOString();
    const observation = payload.runtime_confirmation
      ? { ...payload.runtime_confirmation, supports_forced_update: payload.supports_forced_update }
      : null;
    const { error } = await db
      .from("system_version")
      .update({
        // An old heartbeat must invalidate earlier evidence, never refresh it.
        runtime_confirmation: observation,
        current_version: payload.current_version,
        current_sha: payload.current_sha,
        off_release: payload.off_release,
        latest_version: payload.latest_version,
        compare_failed: payload.compare_failed,
        has_known_release: payload.has_known_release,
        changelog_raw: payload.changelog,
        agent_last_seen_at: receivedAt,
        updated_at: receivedAt,
      })
      .eq("id", 1);
    if (error) {
      logger.error("[system/agent] heartbeat falhou", { error: error.message });
      return fail("internal_error", "I couldn't save the state.", 500);
    }

    // "Is there a request?" has ONE source of truth: the run in `dispatched`.
    const { data: run, error: runLookupError } = await db
      .from("system_update_runs")
      .select("id, status, to_version, force_requested")
      .eq("status", "dispatched")
      .order("dispatched_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (runLookupError) {
      logger.error("[system/agent] heartbeat não conseguiu achar o run pendente", {
        error: runLookupError.message,
      });
      return fail("internal_error", "I couldn't check the update request.", 500);
    }

    // An old agent may pick up a request accepted by a new execution.
    // Do not hand it a force it would ignore and report as ordinary success.
    if (run?.force_requested === true && !supportsForcedUpdate(observation, receivedAt)) {
      const { data: closedRun, error: closingError } = await db
        .from("system_update_runs")
        .update({
          status: "failed",
          finished_at: receivedAt,
          log_tail:
            "The server agent hasn't confirmed support for redoing the update from the screen yet.",
        })
        .eq("id", run.id)
        .eq("status", "dispatched")
        .select("id")
        .maybeSingle();
      if (closingError) {
        logger.error("[system/agent] não consegui recusar o pedido de força sem suporte", {
          error: closingError.message,
        });
        return fail("internal_error", "Couldn't close the update request.", 500);
      }
      if (closedRun)
        await audit({
          action: "system.update_finished",
          resourceType: "system_update_run",
          resourceId: run.id,
          metadata: { status: "failed", reason: "forced_update_not_supported" },
          actingAsPlatformAdmin: true,
        });
      return ok({ update_requested: false, run_id: null, to_version: "", force_requested: false });
    }

    return ok({
      update_requested: Boolean(run),
      run_id: run?.id ?? null,
      // Empty = no named target in the run (route older than #2757, or a run without
      // `to_version`): the agent falls back to the usual last published release.
      to_version: run?.to_version ?? "",
      force_requested: run?.force_requested === true,
    });
  }

  // It has no `run_id`: nobody requested it through the UI, so there is no run in
  // `dispatched` to close.
  if (payload.kind === "rollback") {
    const nowIso = new Date().toISOString();
    // The OUTCOME decides the status, and this is the only place that is decided
    // (#3271). `failed_rolled_back` is the rollback that FINISHED:
    const rolledBackOk = payload.ok === true;
    const rollbackOutcome = rolledBackOk ? "failed_rolled_back" : "failed";
    const { error } = await db.from("system_update_runs").insert({
      from_version: payload.returned_to,
      to_version: payload.failed_version,
      status: rollbackOutcome,
      requested_by: null,
      dispatched_at: nowIso,
      finished_at: nowIso,
      log_tail: payload.reason,
    });
    if (error) {
      // Fatal for THIS message only: without the row, the rollback disappears from
      // the panel and the agent has no way to know (it gets a 500 and logs it).
      logger.error("[system/agent] a volta automática não foi registrada", {
        error: error.message,
      });
      return fail("internal_error", "Couldn't record the automatic rollback.", 500);
    }
    await audit({
      action: "system.update_finished",
      resourceType: "system_update_run",
      // No ID: nobody requested the row, and the insert does not return it.
      metadata: {
        status: rollbackOutcome,
        volta_automatica: true,
        de: payload.failed_version,
        para: payload.returned_to,
      },
      actingAsPlatformAdmin: true,
    });
    return ok({ update_requested: false });
  }

  // Read error ≠ "does not exist": unchecked, a database failure would become a 404
  // and the agent would treat the run as missing — the same defect that failed
  // review before.
  const { data: run, error: runReadError } = await db
    .from("system_update_runs")
    .select("id, status")
    .eq("id", payload.run_id)
    .maybeSingle();

  if (runReadError) {
    logger.error("[system/agent] leitura do run falhou", {
      error: runReadError.message,
      runId: payload.run_id,
    });
    return fail("internal_error", "I couldn't read the update.", 500);
  }

  if (!run) return fail("not_found", "Update not found.", 404);

  if (payload.kind === "run_progress") {
    if (run.status !== "dispatched") {
      return fail("state_conflict", "This update has already finished.", 409);
    }
    const { error } = await db
      .from("system_update_runs")
      .update({ last_step: payload.step })
      .eq("id", payload.run_id);
    if (error) {
      logger.error("[system/agent] run_progress falhou", {
        error: error.message,
        runId: payload.run_id,
      });
      return fail("internal_error", "I couldn't save the step.", 500);
    }
    return ok({ update_requested: false, run_id: payload.run_id });
  }

  if (!canTransition(run.status as RunStatus, payload.status)) {
    return fail("invalid_state_transition", "This update has already finished.", 409);
  }

  // The three DATABASE ROUND columns go in a SEPARATE best-effort write,
  // before the one that closes the run:
  await saveDatabaseRound(db, payload);

  // The write that CLOSES the run is last and is the only fatal one. If it fails,
  // nothing else happens:
  const { error: runUpdateError } = await db
    .from("system_update_runs")
    .update({
      status: payload.status,
      log_tail: payload.log_tail,
      finished_at: new Date().toISOString(),
    })
    .eq("id", payload.run_id);

  if (runUpdateError) {
    logger.error("[system/agent] run_result falhou ao finalizar o run", {
      error: runUpdateError.message,
      runId: payload.run_id,
    });
    return fail("internal_error", "I couldn't finish the update.", 500);
  }

  // Nothing else to "clean up": closing the run IS the end of the request, because the
  // run is the only source of truth about a pending request (see the heartbeat above).

  await audit({
    action: "system.update_finished",
    resourceType: "system_update_run",
    resourceId: payload.run_id,
    metadata: { status: payload.status },
    actingAsPlatformAdmin: true,
  });

  return ok({ update_requested: false, run_id: payload.run_id });
}
