import { describe, expect, it } from "vitest";

import { decideRouting, type RoutingCandidate } from "./decides";
import { isAttendantEligible } from "./eligibility";
import { routingConfigSchema } from "@/lib/schemas/routing";

const NOW = new Date("2026-07-18T15:00:00Z");
const cand = (userId: string): RoutingCandidate => ({ userId, currentLoad: 0, lastAssignedAt: null });

function workerDecisionForMode(mode: string, eligibles: RoutingCandidate[]) {
  const config = routingConfigSchema.parse({ mode });
  return decideRouting({ mode: config.mode, alreadyAssigned: false, eligibles, config, attempts: 0, now: NOW });
}

describe("Dashboard configuration controls worker behavior (G5-04 acceptance 4)", () => {
  it("Dashboard-default manual mode prevents worker assignment", () => {
    const action = workerDecisionForMode("manual", [cand("agent-a")]);
    expect(action).toEqual({ kind: "skip", reason: "manual_mode" });
  });

  it("Switching to round_robin enables worker assignment", () => {
    const action = workerDecisionForMode("round_robin", [cand("agent-a")]);
    expect(action).toEqual({ kind: "assign", userId: "agent-a" });
  });

  it("Dashboard capacity excludes full attendants from assignment", () => {
    expect(isAttendantEligible({ isAvailable: true, capacity: 2, currentLoad: 1 }, NOW)).toBe(true);
    expect(isAttendantEligible({ isAvailable: true, capacity: 1, currentLoad: 1 }, NOW)).toBe(false);

    const action = workerDecisionForMode("round_robin", []);
    expect(action.kind).toBe("requeue");
  });

  it("Dashboard backoff knobs feed worker requeue instead of hardcoded values", () => {
    const config = routingConfigSchema.parse({ mode: "round_robin", backoff_seconds: 120 });
    const action = decideRouting({ mode: "round_robin", alreadyAssigned: false, eligibles: [], config, attempts: 0, now: NOW });
    expect(action.kind).toBe("requeue");
    if (action.kind === "requeue") {
      expect(new Date(action.nextAttemptAt).getTime()).toBe(NOW.getTime() + 120_000);
    }
  });
});
