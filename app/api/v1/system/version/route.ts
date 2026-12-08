/** GET /api/v1/system/version — update state for the UI. */
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { withoutSmtpInInstallation } from "@/lib/email/estado";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  runtimeIdentity,
  runtimeConfirmationSchema,
  newerOfficialRelease,
  supportsForcedUpdate,
} from "@/lib/system/runtime-identity";
import { extractChangelogRange } from "@/lib/system/changelog";
import { isHostSnapshotStale } from "@/lib/system/retrato";
import {
  isRunStale,
  databaseRoundFromRow,
  rollbackContradictedByApp,
  isRollbackSuperseded,
  isSuccessfulVersionAlreadyInstalled,
  type RunStatus,
  type RunStep,
} from "@/lib/system/update-run";

export const dynamic = "force-dynamic";

/** Without news from the agent for 24h, the UI shows the manual path. */
const AGENT_OFFLINE_AFTER_MS = 24 * 60 * 60 * 1000;

export async function GET(_req: NextRequest): Promise<Response> {
  const user = await loadAuthUser();
  // `unauthenticated` (not `unauthorized`): the latter is reserved for the
  // internal secret on host↔app routes (lib/api/errors.ts) — here a session is missing.
  if (!user) return fail("unauthenticated", "Log in to continue.", 401);

  const db = createAdminClient();
  const { data: version, error: versionError } = await db
    .from("system_version")
    .select(
      "runtime_confirmation, current_version, latest_version, off_release, compare_failed, has_known_release, changelog_raw, agent_last_seen_at, updated_at",
    )
    .eq("id", 1)
    .maybeSingle();

  // Without checking the error, a read failure silently becomes `current = ""` —
  // and further down that could masquerade as "no update available".
  if (versionError) {
    logger.error("[system/version] leitura de system_version falhou", {
      error: versionError.message,
    });
    return fail("internal_error", "I couldn't read the update's state.", 500);
  }

  const now = new Date();
  const identity = runtimeIdentity(version?.runtime_confirmation, version?.agent_last_seen_at, now);
  const observation = runtimeConfirmationSchema.safeParse(version?.runtime_confirmation);
  const current =
    identity.status === "legacy" ? (version?.current_version ?? "") : (identity.base_version ?? "");

  // `from_version`/`to_version`/`log_tail` are NOT decoration: on failure, the
  // `system_version` value is the HOST's `git describe`, and the checkout may already
  // have moved.
  const { data: run, error: runError } = await db
    .from("system_update_runs")
    .select(
      "id, status, last_step, dispatched_at, finished_at, from_version, to_version, log_tail, disputa_de_banco, retentativas_do_banco, passada_do_banco, requested_by",
    )
    .order("dispatched_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (runError) {
    logger.error("[system/version] leitura do run mais recente falhou", {
      error: runError.message,
    });
    return fail("internal_error", "I couldn't read the update's state.", 500);
  }

  const lastSeen = version?.agent_last_seen_at ? Date.parse(version.agent_last_seen_at) : NaN;

  // Legacy heartbeats retain their temporal guard, explicitly unverified.
  // Modern observations require all applicable services, identity and freshness.
  const rollbackSuperseded =
    identity.status === "legacy" &&
    isRollbackSuperseded(version?.updated_at, run?.finished_at, current, run);
  const failureDeniedByApp = rollbackContradictedByApp(run, process.env.APP_VERSION, identity);
  const failureSuperseded =
    (run?.status === "failed_rolled_back" || run?.status === "failed") &&
    (rollbackSuperseded || failureDeniedByApp);
  // The other side of the same silence: the run SUCCEEDED and the host has not checked in yet.
  const justInstalled = isSuccessfulVersionAlreadyInstalled(version?.updated_at, run?.finished_at, run, now);

  // Only the host can STATE the installed version, and it alone — `current`. The only
  // run that overrides that is the rollback:
  const running =
    identity.status === "legacy" &&
    run?.status === "failed_rolled_back" &&
    run.from_version &&
    !rollbackSuperseded &&
    !failureDeniedByApp
      ? run.from_version
      : current;

  if (!user.is_platform_admin) {
    return ok({ current_version: running, is_owner: false, identity });
  }

  const latest = version?.latest_version ?? "";
  // The ENTIRE range between what is live and what is about to be installed, not just
  // the target version section. Showing only the target lost warnings:
  const range = latest
    ? extractChangelogRange(version?.changelog_raw ?? "", latest, running)
    : null;

  // #2755 (item 3) — whoever administers the installation must SEE that it does not
  // send email.
  const smtpConfigured = !(await withoutSmtpInInstallation());

  return ok({
    current_version: running,
    identity,
    runtime_services: observation.success ? observation.data.services : null,
    official_latest_version: observation.success
      ? (observation.data.published_release ?? "")
      : (version?.latest_version ?? ""),
    manual_reconciliation_required: identity.customized === true,
    is_owner: true,
    force_update_supported: supportsForcedUpdate(
      version?.runtime_confirmation,
      version?.agent_last_seen_at,
      now,
    ),
    smtp_configured: smtpConfigured,
    latest_version: latest,
    update_available:
      // `!acabouDeInstalar` is the historical step: in the window right after a
      // success, the host has not checked in, `current` names the old version, and the
      // update would look available again.
      Boolean(latest) &&
      !justInstalled &&
      (identity.status === "legacy"
        ? latest !== running
        : identity.status === "confirmed" && newerOfficialRelease(running, latest) === true),
    off_release:
      identity.status === "legacy" ? (version?.off_release ?? false) : identity.customized === true,
    // Without this, the UI reads "no new version announced" as "you are up to date" —
    // and a late installation whose host could not compare is told the wrong thing.
    compare_failed:
      (version?.compare_failed ?? false) || !["legacy", "confirmed"].includes(identity.status),
    // Only matters when `off_release` and without `latest_version` — distinguishes
    // "ahead of the last published release" (a release exists, already contained in HEAD)
    // from an unknown release line.
    has_known_release: version?.has_known_release ?? true,
    agent_online: !Number.isNaN(lastSeen) && now.getTime() - lastSeen < AGENT_OFFLINE_AFTER_MS,
    // SNAPSHOT AGE (#3488). `agent_online` alone does not cover it:
    agent_stale: isHostSnapshotStale(version?.agent_last_seen_at, now),
    // Since when the snapshot is what it is — the UI says "no news since 14:45"
    // instead of an ageless "I don't know", which does not help anyone decide whether
    // to wait.
    agent_last_seen_at: version?.agent_last_seen_at ?? null,
    // The window in which the update FINISHED and the host has not reported it yet.
    just_updated: justInstalled,
    notes:
      range && range.secoes.length > 0
        ? {
            // Consolidated at the top, each saying which version it came from:
            requires_attention: range.secoes
              .filter((s) => s.requiresAttention)
              .map((s) => ({ version: s.version, texto: s.requiresAttention ?? "" })),
            sections: range.secoes.map((s) => ({ version: s.version, body: s.body })),
            // `false` = the received text does not reach the live version, and
            // the last section in the list may be cut mid-sentence.
            complete: range.completa,
          }
        : null,
    run: run
      ? {
          id: run.id,
          // The UI COUNTS time from here. Without this date, the interval between the
          // click and the agent picking up the request is just a row of four dots.
          dispatched_at: run.dispatched_at,
          // `unknown` is derived here, not stored: a dead agent cannot
          // announce its own death.
          status:
            run.status === "dispatched" && isRunStale(run.dispatched_at, now)
              ? ("unknown" as const)
              : (run.status as RunStatus),
          last_step: (run.last_step as RunStep | null) ?? null,
          from_version: run.from_version ?? "",
          to_version: run.to_version ?? "",
          // When the run closed — the time the automatic rollback notice
          // shows ("at 14:10"). Null while the run is still in progress.
          finished_at: run.finished_at ?? null,
          // "Nobody asked for this": the automatic rollback run is born without an author
          // (`agent.sh` reports the fact, not a request).
          volta_automatica:
            run.requested_by === null &&
            run.finished_at != null &&
            run.finished_at === run.dispatched_at,
          log_tail: run.log_tail ?? "",
          superseded: failureSuperseded,
          // What the database round reported — contention, retries, and
          // which pass it closed in.
          rodada_do_banco: databaseRoundFromRow(run),
        }
      : null,
  });
}
