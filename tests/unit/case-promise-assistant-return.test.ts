import { describe, expect, it } from "vitest";

import { casePromiseGate, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";

function ctx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-11-02T12:00:00Z"),
    body: "",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...overrides,
  };
}

const RETURN = "Combinado, retomamos daqui a duas horas.";
const RETURN_WITH_FOLLOW_UP = { disponivel: true, agendadoNesteTurno: true };
const RETURN_WITHOUT_FOLLOW_UP = { disponivel: true, agendadoNesteTurno: false };

describe("casePromiseGate — wizard returns with cases OFF (#2916)", () => {
  it("veto: return phrase + follow-up NOT scheduled, even without cases", () => {
    const verdict = casePromiseGate.evaluate(
      ctx({ casesEnabled: false, body: RETURN, followup: RETURN_WITHOUT_FOLLOW_UP }),
    );
    expect(verdict.pass).toBe(false);
    if (!verdict.pass) {
      expect(verdict.code).toBe("followup_promise_without_followup");
      expect(verdict.reason).toMatch(/schedule_followup/);
    }
  });

  it("passes: return phrase + follow-up scheduled in the shift", () => {
    const verdict = casePromiseGate.evaluate(
      ctx({ casesEnabled: false, body: RETURN, followup: RETURN_WITH_FOLLOW_UP }),
    );
    expect(verdict.pass).toBe(true);
  });

  it("passes: HUMAN promise remains released without cases (not the target of this gate)", () => {
    const verdict = casePromiseGate.evaluate(
      ctx({
        casesEnabled: false,
        body: "vou verificar com a equipe e te retorno",
        followup: RETURN_WITHOUT_FOLLOW_UP,
      }),
    );
    expect(verdict.pass).toBe(true);
  });

  it("veto without teaching non-existent tool when the agent does not have schedule_followup", () => {
    const verdict = casePromiseGate.evaluate(
      ctx({
        casesEnabled: false,
        body: RETURN,
        followup: { disponivel: false, agendadoNesteTurno: false },
      }),
    );
    expect(verdict.pass).toBe(false);
    if (!verdict.pass) {
      expect(verdict.code).toBe("followup_promise_without_followup");
      expect(verdict.reason).not.toMatch(/schedule_followup/);
      expect(verdict.reason).toMatch(/Rephrase the message without promising to get back\./);
    }
  });

  it("passes: sending path that does not inform the return (missing followup)", () => {
    const verdict = casePromiseGate.evaluate(ctx({ casesEnabled: false, body: RETURN }));
    expect(verdict.pass).toBe(true);
  });

  it("cases ON: old behavior intact (case code and reason)", () => {
    const verdict = casePromiseGate.evaluate(
      ctx({ casesEnabled: true, body: RETURN, followup: RETURN_WITHOUT_FOLLOW_UP }),
    );
    expect(verdict.pass).toBe(false);
    if (!verdict.pass) {
      expect(verdict.code).toBe("case_promise_without_case");
      expect(verdict.reason).toMatch(/open_human_case/);
    }
  });

  it("cases ON with open case: passes, as before", () => {
    const verdict = casePromiseGate.evaluate(
      ctx({ casesEnabled: true, hasOpenCase: true, body: RETURN, followup: RETURN_WITHOUT_FOLLOW_UP }),
    );
    expect(verdict.pass).toBe(true);
  });
});
