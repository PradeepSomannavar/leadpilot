import { describe, expect, it } from "vitest";

import {
  avaliarContextoCaro,
  FATIA_DE_CHAMADAS_QUE_AVISA,
  MINIMO_DE_CHAMADAS_MEDIDAS,
  PROPOSITOS_DE_TURNO,
} from "@/lib/ai/usage/agente-caro";

describe("avaliarContextoCaro", () => {
  it("without measurements, no warning and result states not measured", () => {
    const warning = avaliarContextoCaro(null);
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
    const warning = avaliarContextoCaro({ chamadas: MINIMO_DE_CHAMADAS_MEDIDAS - 1, acima_do_limite: 9 });
    expect(warning.medido).toBe(false);
    expect(warning.avisa).toBe(false);
    expect(warning.fatia).toBeCloseTo(9 / (MINIMO_DE_CHAMADAS_MEDIDAS - 1), 10);
  });

  it("above-limit share with enough samples warns with the measured number", () => {
    const warning = avaliarContextoCaro({ chamadas: 100, acima_do_limite: 34 });
    expect(warning.medido).toBe(true);
    expect(warning.avisa).toBe(true);
    expect(warning.percentual).toBe(34);
    expect(warning.chamadas).toBe(100);
    expect(warning.acima_do_limite).toBe(34);
  });

  it("exactly at the limit does not warn: the threshold is above", () => {
    const calls = 100;
    const above = Math.round(calls * FATIA_DE_CHAMADAS_QUE_AVISA);
    const warning = avaliarContextoCaro({ chamadas: calls, acima_do_limite: above });
    expect(warning.fatia).toBe(FATIA_DE_CHAMADAS_QUE_AVISA);
    expect(warning.avisa).toBe(false);
  });

  it("an agent without turns in the period neither warns nor divides by zero", () => {
    const warning = avaliarContextoCaro({ chamadas: 0, acima_do_limite: 0 });
    expect(warning.fatia).toBe(0);
    expect(warning.avisa).toBe(false);
  });

  it("upper count never exceeds lower count: truncated data cannot invent >100% share", () => {
    const warning = avaliarContextoCaro({ chamadas: 30, acima_do_limite: 45 });
    expect(warning.acima_do_limite).toBe(30);
    expect(warning.fatia).toBe(1);
  });
});

describe("purposes counted as turns", () => {
  it("the same two as fn_uso_de_ia", () => {


    expect([...PROPOSITOS_DE_TURNO]).toEqual(["agent_turn", "followup_turn"]);
  });
});
