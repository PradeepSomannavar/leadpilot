import { describe, expect, it } from "vitest";

import {
  fontePrevisao,
  previsao,
  probabilidadeDoLead,
  type EtapaDaPrevisao,
  type LeadDaPrevisao,
} from "@/lib/leads/previsao";

const stageOf = (
  id: string,
  extra: Partial<EtapaDaPrevisao> = {},
): EtapaDaPrevisao => ({
  id,
  name: id,
  is_won: false,
  is_lost: false,
  win_probability: null,
  ...extra,
});

const leadOf = (id: string, extra: Partial<LeadDaPrevisao> = {}): LeadDaPrevisao => ({
  id,
  stage_id: "qualificada",
  status: "open",
  value_cents: null,
  currency: "BRL",
  expected_close_date: null,
  ...extra,
});

const bucket = (currency: string, raw: number, weighted: number, n: number) => ({
  moeda: currency,
  bruto_cents: raw,
  ponderado_cents: weighted,
  n,
  unico: { bruto_cents: raw, ponderado_cents: weighted },
  recorrente_mensal: { bruto_cents: 0, ponderado_cents: 0 },
});


const bucketWithMonthlyFee = (
  currency: string,
  raw: number,
  weighted: number,
  n: number,
  monthlyRaw: number,
  monthlyWeighted: number,
) => ({
  ...bucket(currency, raw, weighted, n),
  recorrente_mensal: { bruto_cents: monthlyRaw, ponderado_cents: monthlyWeighted },
});


function numbers(value: unknown, matches: number[] = []): number[] {
  if (typeof value === "number") matches.push(value);
  else if (Array.isArray(value)) for (const item of value) numbers(item, matches);
  else if (value && typeof value === "object") {
    for (const item of Object.values(value)) numbers(item, matches);
  }
  return matches;
}


const STAGES: EtapaDaPrevisao[] = [
  stageOf("qualificada", { win_probability: 50 }),
  stageOf("proposta", { win_probability: 25 }),
  stageOf("sem_calibracao"),
  stageOf("ganho", { is_won: true }),
  stageOf("perdido", { is_lost: true }),
];

describe("forecast — acceptance criterion for separate currencies", () => {
  it("R$ 10 thousand at 50%, R$ 20 thousand at 25% and € 4 thousand at 50% → R$ 10 thousand + € 2 thousand, separate", () => {
    const leads = [
      leadOf("a", {
        stage_id: "qualificada",
        value_cents: 1_000_000,
        expected_close_date: "2026-10-05",
      }),
      leadOf("b", {
        stage_id: "proposta",
        value_cents: 2_000_000,
        expected_close_date: "2026-10-20",
      }),
      leadOf("c", {
        stage_id: "qualificada",
        currency: "EUR",
        value_cents: 400_000,
        expected_close_date: "2026-10-12",
      }),
    ];

    const r = previsao(leads, STAGES, { fonte: "etapa" });

    expect(r.totais).toEqual([
      bucket("BRL", 3_000_000, 1_000_000, 2),
      bucket("EUR", 400_000, 200_000, 1),
    ]);


    expect(r.meses).toEqual([
      { ...bucket("BRL", 3_000_000, 1_000_000, 2), mes: "2026-10" },
      { ...bucket("EUR", 400_000, 200_000, 1), mes: "2026-10" },
    ]);
    expect(r.sem_data).toEqual([]);
    expect(r.sem_probabilidade).toEqual([]);
  });

  it("different month in same currency creates two bands, not one", () => {
    const r = previsao(
      [
        leadOf("a", { value_cents: 100_000, expected_close_date: "2026-11-02" }),
        leadOf("b", { value_cents: 100_000, expected_close_date: "2026-12-31" }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.meses.map((m) => m.mes)).toEqual(["2026-11", "2026-12"]);
    expect(r.meses.map((m) => m.ponderado_cents)).toEqual([50_000, 50_000]);
  });
});

describe("forecast — buckets never silently becoming zero", () => {
  it("undated lead enters 'sem data' with visible value and weighted value", () => {
    const r = previsao(
      [leadOf("a", { value_cents: 100_000, expected_close_date: null })],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.sem_data).toEqual([bucket("BRL", 100_000, 50_000, 1)]);

    expect(r.meses).toEqual([]);
    expect(r.totais[0]?.ponderado_cents).toBe(50_000);
  });

  it("stage without probability enters 'sem probabilidade' and does NOT add to weighted value", () => {
    const r = previsao(
      [
        leadOf("a", {
          stage_id: "sem_calibracao",
          value_cents: 100_000,
          expected_close_date: "2026-10-10",
        }),
        leadOf("b", { value_cents: 900_000, expected_close_date: "2026-10-11" }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.sem_probabilidade).toEqual([bucket("BRL", 100_000, 0, 1)]);

    expect(r.totais).toEqual([bucket("BRL", 900_000, 450_000, 1)]);
    expect(r.meses).toEqual([{ ...bucket("BRL", 900_000, 450_000, 1), mes: "2026-10" }]);
  });

  it("without probability AND date appears once in 'sem probabilidade'", () => {
    const r = previsao(
      [
        leadOf("a", {
          stage_id: "sem_calibracao",
          value_cents: 50_000,
          expected_close_date: null,
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.sem_probabilidade).toHaveLength(1);
    expect(r.sem_data).toEqual([]);
    expect(r.totais).toEqual([]);
  });

  it("closed deal stays out: rule covers open deals", () => {
    const r = previsao(
      [leadOf("a", { status: "won", value_cents: 100_000, expected_close_date: "2026-10-01" })],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.totais).toEqual([]);
    expect(r.meses).toEqual([]);
    expect(r.sem_data).toEqual([]);
    expect(r.sem_probabilidade).toEqual([]);
  });
});

describe("forecast — BOTH CONTRACT COMPONENTS (issue #3602)", () => {
  it("⭐ setup R$ 3.000 at 50% + monthly R$ 500 at 50% → unico 300.000/150.000 and recorrente_mensal 50.000/25.000, NEVER 350.000/175.000", () => {
    const r = previsao(
      [
        leadOf("a", {
          stage_id: "qualificada",
          value_cents: 300_000,
          expected_close_date: "2026-11-10",
        }),
        leadOf("b", {
          stage_id: "qualificada",
          value_cents: 0,
          recurring_value_cents: 50_000,
          recurring_period: "monthly",
          expected_close_date: "2026-11-20",
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    const month = r.meses[0];
    expect(month?.mes).toBe("2026-11");
    expect(month?.unico).toEqual({ bruto_cents: 300_000, ponderado_cents: 150_000 });
    expect(month?.recorrente_mensal).toEqual({ bruto_cents: 50_000, ponderado_cents: 25_000 });
    expect(r.totais[0]?.unico).toEqual({ bruto_cents: 300_000, ponderado_cents: 150_000 });
    expect(r.totais[0]?.recorrente_mensal).toEqual({
      bruto_cents: 50_000,
      ponderado_cents: 25_000,
    });


    expect(month?.bruto_cents).toBe(300_000);
    expect(month?.ponderado_cents).toBe(150_000);
    expect(month?.n).toBe(2);


    const allNumbers = numbers(r);
    expect(allNumbers).not.toContain(350_000);
    expect(allNumbers).not.toContain(175_000);
  });

  it("undeclared recurring frequency defaults to MONTHLY (slice 1 rule 2)", () => {
    const r = previsao(
      [
        leadOf("a", {
          value_cents: 0,
          recurring_value_cents: 40_000,
          expected_close_date: "2026-11-10",
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.meses[0]?.recorrente_mensal).toEqual({
      bruto_cents: 40_000,
      ponderado_cents: 20_000,
    });
  });

  it("NON-monthly recurrence stays out of recorrente_mensal: enters recorrencia_nao_mensal with value", () => {
    const r = previsao(
      [
        leadOf("a", {
          value_cents: 100_000,
          recurring_value_cents: 120_000,
          recurring_period: "anual",
          expected_close_date: "2026-11-10",
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.meses[0]?.recorrente_mensal).toEqual({ bruto_cents: 0, ponderado_cents: 0 });
    expect(r.meses[0]?.unico).toEqual({ bruto_cents: 100_000, ponderado_cents: 50_000 });
    expect(r.recorrencia_nao_mensal).toEqual([
      { moeda: "BRL", bruto_cents: 120_000, ponderado_cents: 60_000, n: 1 },
    ]);
  });

  it("undated recurring deal: monthly fee appears in 'sem data', never disappears", () => {
    const r = previsao(
      [
        leadOf("a", {
          value_cents: 0,
          recurring_value_cents: 80_000,
          recurring_period: "monthly",
          expected_close_date: null,
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.meses).toEqual([]);
    expect(r.sem_data).toEqual([bucketWithMonthlyFee("BRL", 0, 0, 1, 80_000, 40_000)]);
    expect(r.totais).toEqual([bucketWithMonthlyFee("BRL", 0, 0, 1, 80_000, 40_000)]);
  });

  it("organization without recurrence: recorrente_mensal is ZERO, never null", () => {
    const r = previsao(
      [leadOf("a", { value_cents: 100_000, expected_close_date: "2026-11-10" })],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.totais[0]?.recorrente_mensal).toEqual({ bruto_cents: 0, ponderado_cents: 0 });
    expect(r.meses[0]?.recorrente_mensal).toEqual({ bruto_cents: 0, ponderado_cents: 0 });
    expect(r.sem_data).toEqual([]);
    expect(r.recorrencia_nao_mensal).toEqual([]);
  });

  it("recurrence in stage without probability has weighted 0: visible, not silent zero", () => {
    const r = previsao(
      [
        leadOf("a", {
          stage_id: "sem_calibracao",
          value_cents: 0,
          recurring_value_cents: 60_000,
          expected_close_date: "2026-11-10",
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );

    expect(r.sem_probabilidade).toEqual([bucketWithMonthlyFee("BRL", 0, 0, 1, 60_000, 0)]);
    expect(r.totais).toEqual([]);
    expect(r.meses).toEqual([]);
  });

  it("duration does NOT multiply projection: 12-month contract fee remains MONTHLY", () => {
    const r = previsao(
      [
        leadOf("a", {
          value_cents: 0,
          recurring_value_cents: 50_000,
          recurring_period: "monthly",
          recurring_months: 12,
          expected_close_date: "2026-11-10",
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );



    expect(r.meses[0]?.recorrente_mensal).toEqual({
      bruto_cents: 50_000,
      ponderado_cents: 25_000,
    });
  });
});

describe("probabilidadeDoLead — pipeline-selected source", () => {
  it("WON stage is 100 and LOST stage 0 without stored values", () => {
    const won = stageOf("g", { is_won: true, win_probability: null });
    const lost = stageOf("p", { is_lost: true, win_probability: null });

    expect(probabilidadeDoLead(leadOf("a"), won, "etapa")).toBe(100);
    expect(probabilidadeDoLead(leadOf("a"), lost, "etapa")).toBe(0);
    expect(probabilidadeDoLead(leadOf("a"), won, "ia_quando_houver")).toBe(100);
  });

  it("'etapa' source IGNORES AI even with stored score", () => {
    const r = previsao(
      [
        leadOf("a", {
          value_cents: 100_000,
          expected_close_date: "2026-10-01",
          ai_probability: 90,
        }),
      ],
      STAGES,
      { fonte: "etapa" },
    );


    expect(r.totais[0]?.ponderado_cents).toBe(50_000);
  });

  it("'ia_quando_houver' uses ai_probability when present", () => {
    const r = previsao(
      [
        leadOf("a", {
          value_cents: 100_000,
          expected_close_date: "2026-10-01",
          ai_probability: 80,
        }),
      ],
      STAGES,
      { fonte: "ia_quando_houver" },
    );

    expect(r.fonte).toBe("ia_quando_houver");
    expect(r.totais[0]?.ponderado_cents).toBe(80_000);
  });

  it("'ia_quando_houver' FALLS BACK TO STAGE without AI score", () => {
    const r = previsao(
      [
        leadOf("a", {
          stage_id: "proposta",
          value_cents: 100_000,
          expected_close_date: "2026-10-01",
          ai_probability: null,
        }),
      ],
      STAGES,
      { fonte: "ia_quando_houver" },
    );

    expect(r.totais[0]?.ponderado_cents).toBe(25_000);
  });

  it("AI AND stage without score → 'sem probabilidade' bucket, not zero", () => {
    const r = previsao(
      [
        leadOf("a", {
          stage_id: "sem_calibracao",
          value_cents: 100_000,
          expected_close_date: "2026-10-01",
          ai_probability: null,
        }),
      ],
      STAGES,
      { fonte: "ia_quando_houver" },
    );

    expect(r.totais).toEqual([]);
    expect(r.sem_probabilidade[0]?.bruto_cents).toBe(100_000);
  });

  it("AI score outside 0–100 is clamped, not propagated", () => {
    expect(
      probabilidadeDoLead(leadOf("a", { ai_probability: 400 }), STAGES[0], "ia_quando_houver"),
    ).toBe(100);
    expect(
      probabilidadeDoLead(leadOf("a", { ai_probability: -3 }), STAGES[0], "ia_quando_houver"),
    ).toBe(0);
    expect(
      probabilidadeDoLead(leadOf("a", { ai_probability: NaN }), STAGES[0], "ia_quando_houver"),
    ).toBe(50);
  });

  it("lead without known stage → no probability", () => {
    expect(probabilidadeDoLead(leadOf("a", { stage_id: null }), undefined, "etapa")).toBeNull();
  });
});

describe("fontePrevisao — pipeline declaration", () => {
  it("undeclared defaults to 'etapa'", () => {
    expect(fontePrevisao(null)).toBe("etapa");
    expect(fontePrevisao({})).toBe("etapa");
    expect(fontePrevisao({ previsao: {} })).toBe("etapa");
  });

  it("valid declaration respected", () => {
    expect(fontePrevisao({ previsao: { fonte: "ia_quando_houver" } })).toBe("ia_quando_houver");
  });

  it("malformed value falls back to default instead of breaking read", () => {
    expect(fontePrevisao({ previsao: { fonte: "qualquer_coisa" } })).toBe("etapa");
    expect(fontePrevisao("lixo")).toBe("etapa");
  });
});
