import { runtimeIdentity } from "@/lib/system/runtime-identity";
import { confirmedRuntime } from "@/tests/helpers/runtime-confirmation";
import { describe, expect, it } from "vitest";

import {
  canTransition,
  isRunStale,
  rollbackContradictedByApp,
  isRollbackSuperseded,
  isSuccessfulVersionAlreadyInstalled,
  RUN_STALE_AFTER_MS,
} from "./update-run";

describe("canTransition", () => {
  it("Accepts the agent-reported outcome", () => {
    expect(canTransition("dispatched", "success")).toBe(true);
    expect(canTransition("dispatched", "failed")).toBe(true);
    expect(canTransition("dispatched", "failed_rolled_back")).toBe(true);
  });

  it("Rejects modifying finished runs", () => {
    expect(canTransition("success", "failed")).toBe(false);
    expect(canTransition("failed", "success")).toBe(false);
    expect(canTransition("failed_rolled_back", "success")).toBe(false);
  });

  it("Rejects returning to dispatched", () => {
    expect(canTransition("success", "dispatched")).toBe(false);
    expect(canTransition("dispatched", "dispatched")).toBe(false);
  });
});

describe("isRunStale", () => {
  const dispatched = "2026-07-28T12:00:00.000Z";

  it("Not stale before the limit", () => {
    const now = new Date(Date.parse(dispatched) + RUN_STALE_AFTER_MS - 1000);
    expect(isRunStale(dispatched, now)).toBe(false);
  });

  it("Stale after the limit", () => {
    const now = new Date(Date.parse(dispatched) + RUN_STALE_AFTER_MS + 1000);
    expect(isRunStale(dispatched, now)).toBe(true);
  });

  it("Invalid dates count as stale rather than making unsupported claims", () => {
    expect(isRunStale("isso não é data", new Date())).toBe(true);
  });
});

describe("Rollback superseded", () => {
  const endOfRun = "2026-08-28T01:51:52.000Z";
  const RUN = { from_version: "1.0.0", to_version: "1.1.0" };

  it("Another path installing ANOTHER version after the run supersedes it", () => {
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", endOfRun, "1.2.0", RUN)).toBe(true);
  });

  it("Immediately after rollback, a host reporting the BROKEN version does not supersede the run", () => {
    expect(isRollbackSuperseded("2026-08-28T01:51:58.000Z", endOfRun, "1.1.0", RUN)).toBe(false);
  });

  it("A host reporting the RESTORED version agrees with the run without superseding it", () => {
    expect(isRollbackSuperseded("2026-08-28T01:52:30.000Z", endOfRun, "1.0.0", RUN)).toBe(false);
  });

  it("An agent report before the run leaves rollback as newest", () => {
    expect(isRollbackSuperseded("2026-08-28T01:40:00.000Z", endOfRun, "1.2.0", RUN)).toBe(false);
  });

  it("Unknown reported version conservatively retains the run", () => {
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", endOfRun)).toBe(false);
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", endOfRun, "", RUN)).toBe(false);
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", endOfRun, null, RUN)).toBe(false);
  });

  it("Without run versions, any host report supersedes it", () => {
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", endOfRun, "1.2.0", {})).toBe(true);
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", endOfRun, "1.2.0", null)).toBe(true);
  });

  it("Missing either timestamp makes no claim and retains the run", () => {
    expect(isRollbackSuperseded(null, endOfRun, "1.2.0", RUN)).toBe(false);
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", null, "1.2.0", RUN)).toBe(false);
    expect(isRollbackSuperseded(undefined, undefined)).toBe(false);
  });

  it("Unreadable dates cannot compare; NaN must not accidentally lie", () => {
    expect(isRollbackSuperseded("isso não é data", endOfRun, "1.2.0", RUN)).toBe(false);
    expect(isRollbackSuperseded("2026-09-05T15:35:02.000Z", "isso não é data", "1.2.0", RUN)).toBe(
      false,
    );
  });
});

describe("Successful version already installed", () => {
  const END = "2026-09-11T14:00:00.000Z";
  const RUN = { status: "success", to_version: "1.1.0" };
  const INSIDE = new Date("2026-09-11T14:01:00.000Z");

  it("A successful run governs while the host remains silent", () => {
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T13:55:00.000Z", END, RUN, INSIDE)).toBe(true);
  });

  it("A host heartbeat AFTER completion restores host authority", () => {
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T14:05:00.000Z", END, RUN, INSIDE)).toBe(false);
  });

  it("A same-second tie counts as silent host to avoid reoffering", () => {
    expect(isSuccessfulVersionAlreadyInstalled(END, END, RUN, INSIDE)).toBe(true);
  });

  it("Without host reports, the run is the only available evidence", () => {
    expect(isSuccessfulVersionAlreadyInstalled(null, END, RUN, INSIDE)).toBe(true);
    expect(isSuccessfulVersionAlreadyInstalled(undefined, END, RUN, INSIDE)).toBe(true);
    expect(isSuccessfulVersionAlreadyInstalled("isso não é data", END, RUN, INSIDE)).toBe(true);
  });

  it("After the deadline, silent-host state wins; assumptions are not eternal", () => {
    const expired = new Date(Date.parse(END) + RUN_STALE_AFTER_MS + 60_000);
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T13:55:00.000Z", END, RUN, expired)).toBe(false);
  });

  it("Only applies to SUCCESS; failures and rollbacks have separate ownership", () => {
    for (const status of ["dispatched", "failed", "failed_rolled_back"]) {
      expect(
        isSuccessfulVersionAlreadyInstalled(
          "2026-09-11T13:55:00.000Z",
          END,
          { status, to_version: "1.1.0" },
          INSIDE,
        ),
      ).toBe(false);
    }
  });

  it("Without to_version, makes no claim", () => {
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T13:55:00.000Z", END, { status: "success" }, INSIDE)).toBe(
      false,
    );
    expect(
      isSuccessfulVersionAlreadyInstalled(
        "2026-09-11T13:55:00.000Z",
        END,
        { status: "success", to_version: "" },
        INSIDE,
      ),
    ).toBe(false);
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T13:55:00.000Z", END, null, INSIDE)).toBe(false);
  });

  it("Without finished_at on old-agent runs, makes no claim", () => {
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T13:55:00.000Z", null, RUN, INSIDE)).toBe(false);
    expect(isSuccessfulVersionAlreadyInstalled("2026-09-11T13:55:00.000Z", "isso não é data", RUN, INSIDE)).toBe(
      false,
    );
  });
});

describe("Rollback disproved by app", () => {
  const ROLLBACK = {
    status: "failed_rolled_back",
    to_version: "v1.33.0",
    from_version: "1.32.1",
    finished_at: "2026-10-20T11:59:00.000Z",
  };
  const proof = runtimeIdentity(
    confirmedRuntime("1.33.0", "2026-10-20T12:00:00.000Z"),
    "2026-10-20T12:00:00.000Z",
    new Date("2026-10-20T12:00:00.000Z"),
  );

  it("Reinstalling the same version with later host confirmation supersedes failure", () => {
    expect(rollbackContradictedByApp(ROLLBACK, "1.33.0", proof)).toBe(true);
    expect(rollbackContradictedByApp(ROLLBACK, "v1.33.0", proof)).toBe(true);
    expect(rollbackContradictedByApp({ ...ROLLBACK, status: "failed" }, "1.33.0", proof)).toBe(
      true,
    );
  });

  it("A genuine rollback responds with the previous version", () => {
    expect(rollbackContradictedByApp(ROLLBACK, "1.32.1")).toBe(false);
  });

  it("Unreadable version or nonfailed run makes no claim", () => {
    expect(rollbackContradictedByApp(ROLLBACK, null)).toBe(false);
    expect(rollbackContradictedByApp({ status: "success", to_version: "1.33.0" }, "1.33.0")).toBe(
      false,
    );
    expect(rollbackContradictedByApp({ status: "failed_rolled_back" }, "1.33.0")).toBe(false);
    expect(rollbackContradictedByApp(null, "1.33.0")).toBe(false);
  });
});
