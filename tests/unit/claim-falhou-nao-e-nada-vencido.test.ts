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

describe("claim que falha não se disfarça de 'nada vencido'", () => {
  let erro: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    erro = vi.spyOn(logger, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    erro.mockRestore();
  });

  it("claim falhando deixa sinal E marca o summary", async () => {
    const s = await runFollowupTick(
      deps(async () => {
        throw new Error("connection refused");
      }),
    );

    expect(s.claimed, "sem enrollments, como antes").toBe(0);
    expect(s.claim_falhou, "o summary distingue os dois zeros").toBe(true);
    expect(erro, "falha de infra sem sinal é follow-up morrendo em silêncio").toHaveBeenCalled();
  });

  it("tick normal sem nada vencido NÃO grita (alarme que sempre toca é desligado)", async () => {
    const s = await runFollowupTick(deps(async () => []));

    expect(s.claimed).toBe(0);
    expect(s.claim_falhou, "nada vencido não é falha").toBeFalsy();
    expect(erro, "o caminho normal precisa ficar quieto").not.toHaveBeenCalled();
  });
});
