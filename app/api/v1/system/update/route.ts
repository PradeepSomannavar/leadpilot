import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/system/update — the owner's click. */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
} from "@/lib/auth/requirePlatformAdmin";
import { loadAuthUser } from "@/lib/auth/server";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  runtimeIdentity,
  newerOfficialRelease,
  supportsForcedUpdate,
} from "@/lib/system/runtime-identity";
import { ehVersaoPublicada, isRunStale } from "@/lib/system/update-run";

export const dynamic = "force-dynamic";

const RUN_IN_PROGRESS_MESSAGE = "An update is already in progress.";
const NO_FAILURE_TO_UNDO = "There's no failed update to undo right now.";
const NO_FAILURE_TO_FORCE = "There's no failed update to force right now.";

/**
 * The body is read leniently on purpose: the old button in the UI itself sends
 * `{}` (and an even older version sends no body at all).
 */
const requestBodySchema = z.object({ rollback: z.boolean().optional(), force: z.boolean().optional() });

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const user = await loadAuthUser();
  // `unauthenticated` (not `unauthorized`): the latter is reserved for the
  // internal secret on host↔app routes (lib/api/errors.ts) — here a session is missing.
  if (!user) return fail("unauthenticated", "Log in to continue.", 401);
  // Updating the server is a WRITE to the installation: support_readonly and sessions
  // with MFA debt do not trigger it. The 401 above stays: no session means `unauthenticated`.
  try {
    await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(
      err,
      undefined,
      "Only the server owner can update the system.",
    );
  }

  const db = createAdminClient();
  const { data: version, error: versionError } = await db
    .from("system_version")
    .select(
      "current_version, latest_version, runtime_confirmation, agent_last_seen_at, compare_failed",
    )
    .eq("id", 1)
    .maybeSingle();

  // Without checking the error, a read failure (outage, network) leaves `current`
  // and `latest` empty — and falls straight into the 409 "you're already up to date" below.
  if (versionError) {
    logger.error("[system/update] leitura de system_version falhou", {
      error: versionError.message,
    });
    return fail("internal_error", "I couldn't read the update's state.", 500);
  }

  const identity = runtimeIdentity(version?.runtime_confirmation, version?.agent_last_seen_at);
  const current =
    identity.status === "legacy" ? (version?.current_version ?? "") : (identity.base_version ?? "");
  const latest = version?.latest_version ?? "";

  const body = requestBodySchema.safeParse(await req.json().catch(() => ({})));
  // Force and rollback are two distinct requests over the SAME failed run;
  const wantsForce = body.success && body.data.force === true;
  const wantsRollback = body.success && body.data.rollback === true && !wantsForce;

  // A customized image must be reconciled, including on rollback: replacing
  // it with a public tag would silently remove patches.
  if (identity.customized === true) {
    return fail(
      "state_conflict",
      "This installation is custom. Reconcile the changes before swapping the images.",
      409,
    );
  }
  if (identity.status !== "legacy" && identity.status !== "confirmed") {
    return fail(
      "state_conflict",
      "The services' execution hasn't been confirmed yet. Wait for the server's next check.",
      409,
    );
  }
  if (
    !wantsRollback &&
    !wantsForce &&
    (version?.compare_failed ||
      (identity.status === "confirmed" && newerOfficialRelease(current, latest) !== true))
  ) {
    return fail(
      "state_conflict",
      "There's no later confirmed update for this installation.",
      409,
    );
  }

  if (
    wantsForce &&
    !supportsForcedUpdate(version?.runtime_confirmation, version?.agent_last_seen_at)
  ) {
    return fail(
      "state_conflict",
      "The server agent hasn't confirmed support for redoing the update from the screen yet.",
      409,
    );
  }

  // A ROLLBACK request is not just any update: the target is the version the last
  // attempt LEFT (`from_version`), never the last published release.
  let rollbackTarget = "";
  // The command the force button runs and the `--to` it produces — both derived from
  // the SAME failed run, as `comandoDeVolta` does in the UI.
  let forceTarget = "";
  let forceCommand = "";
  let previousForceRun = "";
  if (wantsRollback) {
    const { data: lastAttempt, error: readFailure } = await db
      .from("system_update_runs")
      .select("id, status, from_version")
      .order("dispatched_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (readFailure) {
      logger.error("[system/update] leitura do run da volta falhou", {
        error: readFailure.message,
      });
      return fail("internal_error", "I couldn't read the last update.", 500);
    }

    const falhou =
      lastAttempt?.status === "failed" || lastAttempt?.status === "failed_rolled_back";
    const de = (lastAttempt?.from_version ?? "").trim();
    if (!falhou || !de) return fail("state_conflict", NO_FAILURE_TO_UNDO, 409);

    // The SAME criteria as the UI's `comandoDeVolta`: a named rollback only exists
    // when the version we left is a published version.
    if (!ehVersaoPublicada(de)) {
      return fail(
        "state_conflict",
        "I don't know which version to go back to: the last update came from an installation with no published version. Whoever has access to the server can run the command the screen shows.",
        409,
      );
    }
    // The agent runs `update.sh --to <this>`, and repository tags carry the
    // "v" — `git describe` returns it, but not every source stores it that way.
    rollbackTarget = /^v/i.test(de) ? de : `v${de}`;
  }

  // The SAME failed run as the rollback, and the SAME calculation the UI does in
  // `comandoDeVolta`:
  if (wantsForce) {
    const { data: lastAttempt, error: readFailure } = await db
      .from("system_update_runs")
      .select("id, status, from_version")
      .order("dispatched_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (readFailure) {
      // Silence here would change the ACTION: the button would run `--force` without `--to`
      // while the UI promised to return to the previous version.
      logger.error("[system/update] leitura do run da força falhou", {
        error: readFailure.message,
      });
      return fail("internal_error", "Couldn't build the force request.", 500);
    }

    const falhou =
      lastAttempt?.status === "failed" || lastAttempt?.status === "failed_rolled_back";
    // There is nothing to force after success: the UI only opens the button in a
    // failure state, and a stale click (or outdated client) lands here.
    if (!falhou) return fail("state_conflict", NO_FAILURE_TO_FORCE, 409);

    // Literal mirror of `UpdatePanel.comandoDeVolta`, including its normalization
    // limit:
    const previousVersion = (lastAttempt?.from_version ?? "").replace(/^v/i, "");
    const isPublished = ehVersaoPublicada(previousVersion);
    forceCommand = isPublished
      ? `bash hostgator-setup-kit/update.sh --to v${previousVersion} --force`
      : "bash hostgator-setup-kit/update.sh --force";
    forceTarget = isPublished ? `v${previousVersion}` : "";
    previousForceRun = lastAttempt?.id ?? "";
  }

  // Only force (and rollback) gets past here: `latest === current` is exactly the
  // failure state the button exists to escape — the checkout worked, but the services
  // are still on the old version.
  if (!wantsRollback && !wantsForce && (!latest || latest === current)) {
    return fail("state_conflict", "You're already on the latest version.", 409);
  }

  const { data: running } = await db
    .from("system_update_runs")
    .select("id, status, dispatched_at")
    .eq("status", "dispatched")
    .order("dispatched_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (running) {
    if (!isRunStale(running.dispatched_at, new Date())) {
      return fail("state_conflict", RUN_IN_PROGRESS_MESSAGE, 409);
    }
    // Stale "dispatched" run (>15min, RUN_STALE_AFTER_MS): the host agent
    // died midway (crash, VPS reboot, bug) without ever reporting the outcome.
    const { error: staleError } = await db
      .from("system_update_runs")
      .update({
        status: "failed",
        finished_at: new Date().toISOString(),
        log_tail:
          "Run abandoned: the host agent didn't report the outcome in time (agent stopped or stuck).",
      })
      .eq("id", running.id)
      .eq("status", "dispatched");
    if (staleError) {
      logger.error("[system/update] não consegui expirar o run travado", {
        error: staleError.message,
        runId: running.id,
      });
      return fail("internal_error", "I couldn't release the stuck update.", 500);
    }
  }

  // The run target: the requested force (#2756), the requested rollback (#2757), or —
  // on the usual path — the last published release.
  const target = forceTarget || rollbackTarget || latest;

  const { data: run, error } = await db
    .from("system_update_runs")
    .insert({
      from_version: current,
      to_version: target,
      status: "dispatched",
      force_requested: wantsForce,
      requested_by: user.id,
    })
    .select()
    .single();

  if (error) {
    // Extension preparation and updates share the same database guard
    // (migration 0271). The refusal has a way out through management; it is not an outage.
    if (error.code === "P0001" && error.message === "extension_preparation_in_progress") {
      return fail(
        "state_conflict",
        "There's an extension in preparation. Open Extensions: in Recent activity, whoever requested it can resume the request, and any installation owner can cancel it before updating the system.",
        409,
      );
    }
    // The partial unique index `uniq_system_update_runs_dispatched` (migration
    // 0090) is the database guarantee against two near-simultaneous clicks:
    if (error.code === "23505") {
      return fail("state_conflict", RUN_IN_PROGRESS_MESSAGE, 409);
    }
    logger.error("[system/update] insert do run falhou", { error: error.message });
    return fail("internal_error", "I couldn't register the update request.", 500);
  }

  if (!run) {
    return fail("internal_error", "I couldn't register the update request.", 500);
  }

  // The run created above is the order — and it is the ONLY one. A second write used
  // to live here (`update_requested_at/by` on `system_version`) answering the same
  // question, and it was removed.

  // Proof that the click became a command (#2756): the command derived here is the
  // SAME one the UI shows next to the button, and this log records it without SSH.
  if (wantsForce) {
    logger.info("[system/update] força pedida", {
      comando: forceCommand,
      alvo: target,
      run_anterior: previousForceRun,
    });
  }

  await audit({
    action: "system.update_requested",
    actorUserId: user.id,
    resourceType: "system_update_run",
    resourceId: run.id,
    // `rollback` distinguishes a rollback request from an update: they are the SAME
    // action in the database and the agent, and the audit is where the two stay
    // distinguishable.
    metadata: {
      from_version: current,
      to_version: target,
      rollback: wantsRollback,
      ...(wantsForce ? { force: true, comando: forceCommand } : {}),
    },
    actingAsPlatformAdmin: true,
  });

  return ok({ run_id: run.id, to_version: target });
}
