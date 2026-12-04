import { describe, expect, it } from "vitest";

import { descreveEspera, leituraDoPlano } from "./plano-de-tempo";
import { esperaPlanejadaDe } from "./timing-plan";

/** Um plano no formato que o MOTOR escreve (timing-plan.ts, migration 0144). */
function plan(over: Record<string, unknown> = {}) {
  return {
    decidido_em: "2026-08-10T10:00:00.000Z",
    modelo: "anthropic/claude-sonnet-4-6",
    esperas: {
      "wait-1": {
        escolhido_ms: 14_400_000,
        min_ms: 3_600_000,
        max_ms: 14_400_000,
        proposto_ms: 259_200_000,
        clampado: true,
        motivo: "o cliente pediu para retomar depois do almoço",
      },
    },
    ...over,
  };
}

describe("leituraDoPlano", () => {
  it("reads engine-written plans", () => {
    const p = leituraDoPlano(plan());
    expect(p?.esperas["wait-1"]?.clampado).toBe(true);
    expect(p?.modelo).toBe("anthropic/claude-sonnet-4-6");
  });

  it("absent plans invent no placeholder for v1/fixed waits", () => {
    expect(leituraDoPlano(null)).toBeNull();
    expect(leituraDoPlano(undefined)).toBeNull();
    expect(leituraDoPlano({})).toBeNull();
    expect(leituraDoPlano(plan({ esperas: {} }))).toBeNull();
  });

  it.each([
    ["espera sem proposto_ms", plan({ esperas: { "wait-1": { escolhido_ms: 1, min_ms: 0, max_ms: 2, clampado: false, motivo: "x" } } })],
    ["espera sem motivo", plan({ esperas: { "wait-1": { escolhido_ms: 1, min_ms: 0, max_ms: 2, proposto_ms: 1, clampado: false } } })],
    ["sem decidido_em", plan({ decidido_em: undefined })],
    ["esperas não é objeto", plan({ esperas: "torto" })],
    ["lixo completo", { qualquer: "coisa" }],
  ])("UI rejects engine-rejected plans: %s", (_label, raw) => {
    expect(esperaPlanejadaDe(raw, "wait-1")).toBeNull();
    expect(leituraDoPlano(raw)).toBeNull();
  });

  it("UI accepts engine-ACCEPTED plans", () => {
    const good = plan();
    expect(esperaPlanejadaDe(good, "wait-1")).not.toBeNull();
    expect(leituraDoPlano(good)).not.toBeNull();
  });
});

describe("descreveEspera", () => {
  it("states chosen duration, limit and reason", () => {
    const d = descreveEspera({
      escolhido_ms: 14_400_000,
      min_ms: 3_600_000,
      max_ms: 14_400_000,
      proposto_ms: 259_200_000,
      clampado: true,
      motivo: "o cliente pediu para retomar depois do almoço",
    });
    expect(d.escolhido).toBe("4 horas");
    expect(d.faixa).toBe("your limit: from 1 hora to 4 horas");
    expect(d.motivo).toBe("o cliente pediu para retomar depois do almoço");
  });

  it("clamping displays HOW MUCH AI requested for operator decisions", () => {
    const d = descreveEspera({
      escolhido_ms: 43_200_000,
      min_ms: 3_600_000,
      max_ms: 43_200_000,
      proposto_ms: 259_200_000,
      clampado: true,
      motivo: "cliente sumiu, vale esperar bastante",
    });
    expect(d.pedido).toBe("3 dias");
  });

  it("unclamped plans omit nonexistent differences", () => {
    const d = descreveEspera({
      escolhido_ms: 7_200_000,
      min_ms: 3_600_000,
      max_ms: 43_200_000,
      proposto_ms: 7_200_000,
      clampado: false,
      motivo: "duas horas bastam",
    });
    expect(d.pedido).toBeNull();
  });
});
