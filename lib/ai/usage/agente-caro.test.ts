import { describe, expect, it } from "vitest";

import {
  evaluateExpensiveContext,
  CALL_SHARE_NOTICE_THRESHOLD,
  MIN_MEASURED_CALLS,
  TURN_PURPOSES,
} from "@/lib/ai/usage/agent-expensive";

describe("avaliarContextoCaro", () => {
  it("without measurements, no warning and result states not measured", () => {
    const warning = evaluateExpensiveContext(null);
    expect(warning).toEqual({
      medido: false,
      chamadas: 0,
      acima_do_limite: 0,
      fatia: 0,
      percentual: 0,
      avisa: false,
    });
  });

  it("a small sample does not warn even with half its calls above the limit", () => {
    const warning = evaluateExpensiveContext({ chamadas: MIN_MEASURED_CALLS - 1, acima_do_limite: 9 });
    expect(warning.medido).toBe(false);
    expect(warning.avisa).toBe(false);
    expect(warning.fatia).toBeCloseTo(9 / (MIN_MEASURED_CALLS - 1), 10);
  });

  it("above-limit share with enough samples warns with the measured number", () => {
    const warning = evaluateExpensiveContext({ chamadas: 100, acima_do_limite: 34 });
    expect(warning.medido).toBe(true);
    expect(warning.avisa).toBe(true);
    expect(warning.percentual).toBe(34);
    expect(warning.chamadas).toBe(100);
    expect(warning.acima_do_limite).toBe(34);
  });

  it("exactly at the limit does not warn: the threshold is above", () => {
    const calls = 100;
    const above = Math.round(calls * CALL_SHARE_NOTICE_THRESHOLD);
    const warning = evaluateExpensiveContext({ chamadas: calls, acima_do_limite: above });
    expect(warning.fatia).toBe(CALL_SHARE_NOTICE_THRESHOLD);
    expect(warning.avisa).toBe(false);
  });

  it("an agent without turns in the period neither warns nor divides by zero", () => {
    const warning = evaluateExpensiveContext({ chamadas: 0, acima_do_limite: 0 });
    expect(warning.fatia).toBe(0);
    expect(warning.avisa).toBe(false);
  });

  it("upper count never exceeds lower count: truncated data cannot invent >100% share", () => {
    const warning = evaluateExpensiveContext({ chamadas: 30, acima_do_limite: 45 });
    expect(warning.acima_do_limite).toBe(30);
    expect(warning.fatia).toBe(1);
  });
});

describe("purposes counted as turns", () => {
  it("the same two as fn_uso_de_ia", () => {


    expect([...TURN_PURPOSES]).toEqual(["agent_turn", "followup_turn"]);
  });
});
