import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { runFollowupTick } from "@/lib/followup/engine";
import { logger } from "@/lib/logger";

function deps(claim: () => Promise<never[]> | never) {
  return {
    db: {
      claimDueEnrollments: claim,
      loadFlowGraph: async () => null,
      loadLeadFacts: async () => ({ lead_stage: null, tags: [] }),
      updateEnrollment: async () => {},
      insertEvent: async () => {},
    },
    clock: () => new Date("2026-08-05T12:00:00Z"),
    enqueueJob: async () => {},
  } as never;
}

describe("claim that fails is not disguised as 'nothing won'", () => {
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    error = vi.spyOn(logger, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    error.mockRestore();
  });

  it("claim failing leaves a signal and marks the summary", async () => {
    const s = await runFollowupTick(
      deps(async () => {
        throw new Error("connection refused");
      }),
    );

    expect(s.claimed, "sem enrollments, como antes").toBe(0);
    expect(s.claim_falhou, "o summary distingue os dois zeros").toBe(true);
    expect(error, "falha de infra sem sinal é follow-up morrendo em silêncio").toHaveBeenCalled();
  });

  it("normal tick with nothing due DOES NOT scream (alarm that always rings is turned off)", async () => {
    const s = await runFollowupTick(deps(async () => []));

    expect(s.claimed).toBe(0);
    expect(s.claim_falhou, "nada vencido não é falha").toBeFalsy();
    expect(error, "o caminho normal precisa ficar quieto").not.toHaveBeenCalled();
  });
});
