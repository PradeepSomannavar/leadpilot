import { failureSupersededByRuntime, type RuntimeIdentity } from "@/lib/system/runtime-identity";


export type RunStatus = "dispatched" | "success" | "failed" | "failed_rolled_back";
export type RunStep = "backup" | "code" | "database";

export const RUN_STALE_AFTER_MS = 15 * 60 * 1000;

const TERMINAL: readonly RunStatus[] = ["success", "failed", "failed_rolled_back"];

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return from === "dispatched" && TERMINAL.includes(to);
}

export function isRunStale(dispatchedAt: string, now: Date): boolean {
  const started = Date.parse(dispatchedAt);
  if (Number.isNaN(started)) return true;
  return now.getTime() - started > RUN_STALE_AFTER_MS;
}

export function isRollbackSuperseded(
  versionUpdatedAt: string | null | undefined,
  runFinishedAt: string | null | undefined,
  versionReportedByHost?: string | null | undefined,
  run?: { from_version?: string | null; to_version?: string | null } | null,
): boolean {
  if (!versionUpdatedAt || !runFinishedAt) return false;
  const stored = Date.parse(versionUpdatedAt);
  const finished = Date.parse(runFinishedAt);
  if (Number.isNaN(stored) || Number.isNaN(finished)) return false;
  if (stored <= finished) return false;

  if (!versionReportedByHost) return false;
  const describedByRun = [run?.to_version, run?.from_version].filter(Boolean);
  return !describedByRun.includes(versionReportedByHost);
}

export function isSuccessfulVersionAlreadyInstalled(
  versionUpdatedAt: string | null | undefined,
  runFinishedAt: string | null | undefined,
  run?: { status?: string | null; to_version?: string | null } | null,
  now?: Date,
): boolean {
  if (run?.status !== "success" || !run.to_version) return false;
  if (!runFinishedAt) return false;
  const finishedLocal = Date.parse(runFinishedAt);
  if (Number.isNaN(finishedLocal)) return false;
  const nowLocal = now ?? new Date();
  if (nowLocal.getTime() - finishedLocal > RUN_STALE_AFTER_MS) return false;
  if (!versionUpdatedAt) return true;
  const storedLocal = Date.parse(versionUpdatedAt);
  if (Number.isNaN(storedLocal)) return true;
  return storedLocal <= finishedLocal;
}

export type DatabaseRound = {
  disputa: boolean;
  retentativas: number;
  passada: number;
};

export function databaseRoundFromRow(
  row:
    | {
        database_lock_contention?: boolean | null;
        database_retries?: number | null;
        database_pass?: number | null;
      }
    | null
    | undefined,
): DatabaseRound | null {
  if (!row) return null;
  if (typeof row.database_lock_contention !== "boolean") return null;
  if (typeof row.database_retries !== "number") return null;
  if (typeof row.database_pass !== "number") return null;
  return {
    disputa: row.database_lock_contention,
    retentativas: row.database_retries,
    passada: row.database_pass,
  };
}

function passesByExpanded(previous: number): string {
  return previous === 2 ? "two passes" : `${previous} passes`;
}

function retriesByExpanded(retries: number): string {
  return retries === 1 ? "one retry" : `${retries} retries`;
}

export function databaseRoundText(round: DatabaseRound | null | undefined): string | null {
  if (!round) return null;

  const { disputa: race, retentativas: retriesLocal, passada: previousLocal } = round;
  if (typeof race !== "boolean") return null;
  if (!Number.isInteger(retriesLocal) || retriesLocal < 0) return null;
  if (!Number.isInteger(previousLocal) || previousLocal < 1) return null;
  if (previousLocal < retriesLocal + 1) return null;

  if (retriesLocal === 0) {
    return race
      ? "There was contention with the system using the database, but the first pass closed."
      : "The database updated in one go, on the first pass, without contention with the live system.";
  }

  if (race) {
    return `The database was in contention with the live system: it took ${passesByExpanded(
      previousLocal,
    )} and ${retriesByExpanded(retriesLocal)} until the database update closed.`;
  }

  return null;
}

function withoutPrefixV(version: string): string {
  return version.trim().replace(/^v/i, "");
}

export function isPublishedVersion(versionLocal: string | null | undefined): boolean {
  return /^\d+\.\d+\.\d+$/.test(withoutPrefixV(versionLocal ?? ""));
}

/** APP_VERSION corroborates a later host observation; it never replaces it. */
export function rollbackContradictedByApp(
  run:
    | {
        status?: string | null;
        to_version?: string | null;
        from_version?: string | null;
        finished_at?: string | null;
      }
    | null
    | undefined,
  versionInExecution: string | null | undefined,
  confirmation?: RuntimeIdentity,
): boolean {
  if (!confirmation || !failureSupersededByRuntime(confirmation, run)) return false;
  return Boolean(versionInExecution) && confirmation.base_version === withoutPrefixV(versionInExecution!);
}
