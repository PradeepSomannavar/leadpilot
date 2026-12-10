import { describe, expect, it } from "vitest";

import {
  DEFAULT_ABANDONMENT_HOURS,
  formatDuration,
  formatMeasurement,
  buildPairs,
  ratio,
  automationRate,
  readAbandonmentHours,
  abandonmentRate,
  workaroundRate,
  silentWaitRate,
  repeatQuestionRate,
  vetoesPerExecution,
  type RawFriction,
} from "@/lib/metrics/atrito";


const RAW: RawFriction = {
  escopo: {
    demandas: 40, de: "2026-07-01T00:00:00Z", ate: "2026-08-01T00:00:00Z",
    abandono_horas: 72, repeticao_min: 0.7, espera_horas: 4,
    demandas_com_caso: 25, demandas_abertas: 18, denominador: "demandas",
  },
  cliente: {
    turnos_p50: 7,
    turnos_p90: 21,
    insistencia_media: 2.5,
    insistencia_max: 6,
    pedidos_de_humano: 11,
    descadastros: 3,
    abandonos: 9,
    conversas_com_fala_nossa: 60,
    reperguntas: 7,
    perguntas_com_resposta: 50,
    esperas_caladas: 4,
    esperas_medidas: 80,
    espera_resposta_p90_s: 1800,
    repeticao_pos_passagem: 4,
    passagens_medidas: 10,
  },
  empresa: {
    intervencoes_por_demanda: 1.4,
    espera_humana_p50_s: 900,
    espera_humana_p90_s: 7200,
    retrabalho: 5,
    vetos: 18,
    execucoes_medidas: 120,
    envios_por_ia: 600,
    envios_por_automacao: 150,
    envios_por_integracao: 75,
    envios_humano_no_sistema: 300,
    envios_humano_fora: 100,
    demandas_sem_proximo_passo: 6,
  },
  eficiencia: { ganhos: 12, perdidos: 8 },
};

describe("rule 3.3 — no efficiency is published alone", () => {
  const pairs = buildPairs(RAW);

  it("there is at least one pair (otherwise the gate is vacuum)", () => {
    expect(pairs.length).toBeGreaterThan(0);
  });

  it.each(buildPairs(RAW).map((p) => [p.chave, p] as const))(
    "pair %s has efficiency and at least one damage",
    (key, pair) => {
      expect(pair.eficiencia).toBeDefined();
      expect(pair.eficiencia.rotulo.length).toBeGreaterThan(0);
      expect(pair.danos.length).toBeGreaterThanOrEqual(1);
      for (const d of pair.danos) {
        expect(d.rotulo.length).toBeGreaterThan(0);
      }
    },
  );

  it("the pairs' keys are unique — two pairs with the same key disappear on the screen", () => {
    const keys = pairs.map((p) => p.chave);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("covers the four fronts of Phase 1 of spec 17", () => {
    expect(pairs.map((p) => p.chave).sort()).toEqual(
      ["automacao", "contencao", "conversao", "custo_humano"].sort(),
    );
  });

  it("the agent's insistence is published — it is the defect that motivated the spec", () => {
    const conversion = pairs.find((p) => p.chave === "conversao");
    expect(conversion?.danos.map((d) => d.chave)).toContain("insistencia_media");
  });

  it("the insistence of the WORST CASE is published in the media", () => {
    const conversion = pairs.find((p) => p.chave === "conversao");
    const keys = conversion?.danos.map((d) => d.chave) ?? [];
    expect(keys).toContain("insistencia_max");

    expect(keys.indexOf("insistencia_max")).toBeGreaterThan(
      keys.indexOf("insistencia_media"),
    );
  });

  it("equal p50 and p90 are explained as a small base, not a homogeneous row", () => {


    const equal = buildPairs({
      ...RAW,
      empresa: { ...RAW.empresa, espera_humana_p50_s: 900, espera_humana_p90_s: 900 },
    });
    const p90 = equal
      .find((p) => p.chave === "custo_humano")
      ?.danos.find((d) => d.chave === "espera_humana_p90_s");
    expect(p90?.nota).toMatch(/there are too few measured waits in the period for the two to diverge\./i);


    const p90Different = pairs
      .find((p) => p.chave === "custo_humano")
      ?.danos.find((d) => d.chave === "espera_humana_p90_s");
    expect(p90Different?.nota).toMatch(/The p90 is the experience of those who wait longest — the median hides it\./i);
  });

  it("contour rate is published — measures the tool being avoided", () => {
    const automation = pairs.find((p) => p.chave === "automacao");
    expect(automation?.danos.map((d) => d.chave)).toContain("taxa_de_contorno");
  });
});

describe("abandonment and the ruler (Phase 2)", () => {
  const pairs = buildPairs(RAW);
  const conversion = pairs.find((p) => p.chave === "conversao")!;

  it("abandonment is published — it is the loss that no one complains about", () => {


    expect(conversion.danos.map((d) => d.chave)).toContain("taxa_de_abandono");
  });

  it("the fee is about the conversations WE SPEAK IN, not the total", () => {

    expect(abandonmentRate(RAW.cliente)).toBeCloseTo(0.15, 6);
  });

  it("org where the system never spoke does not report '0% abandonment'", () => {
    expect(abandonmentRate({ ...RAW.cliente, abandonos: 0, conversas_com_fala_nossa: 0 })).toBeNull();
  });

  it("the RULER appears on the label — number without ruler does not compare", () => {


    const damage = conversion.danos.find((d) => d.chave === "taxa_de_abandono")!;
    expect(damage.rotulo).toContain("72h");

    const otherRule = buildPairs({ ...RAW, escopo: { ...RAW.escopo, abandono_horas: 24 } });
    const damage24 = otherRule
      .find((p) => p.chave === "conversao")!
      .danos.find((d) => d.chave === "taxa_de_abandono")!;
    expect(damage24.rotulo).toContain("24h");
    expect(damage24.rotulo).not.toContain("72h");
  });

  it("the note shows the raw components, not just the reason", () => {

    const damage = conversion.danos.find((d) => d.chave === "taxa_de_abandono")!;
    expect(damage.nota).toContain("9");
    expect(damage.nota).toContain("60");
  });
});

describe("readAbandonoHoras — ruler coming from free jsonb", () => {
  it("absent, null or empty falls into default", () => {
    expect(readAbandonmentHours(undefined)).toBe(DEFAULT_ABANDONMENT_HOURS);
    expect(readAbandonmentHours(null)).toBe(DEFAULT_ABANDONMENT_HOURS);
    expect(readAbandonmentHours({})).toBe(DEFAULT_ABANDONMENT_HOURS);
    expect(readAbandonmentHours({ atrito: {} })).toBe(DEFAULT_ABANDONMENT_HOURS);
  });

  it("valid value is respected", () => {
    expect(readAbandonmentHours({ atrito: { abandono_horas: 48 } })).toBe(48);
  });

  it("garbage DOES NOT knock down the panel or become NaN on the label", () => {


    for (const lixo of ["abc", {}, [], true, 2.5, Number.NaN]) {
      expect(readAbandonmentHours({ atrito: { abandono_horas: lixo } })).toBe(DEFAULT_ABANDONMENT_HOURS);
    }
  });

  it("value outside the range falls into default", () => {
    expect(readAbandonmentHours({ atrito: { abandono_horas: 0 } })).toBe(DEFAULT_ABANDONMENT_HOURS);
    expect(readAbandonmentHours({ atrito: { abandono_horas: -5 } })).toBe(DEFAULT_ABANDONMENT_HOURS);
    expect(readAbandonmentHours({ atrito: { abandono_horas: 99999 } })).toBe(DEFAULT_ABANDONMENT_HOURS);
  });
});

describe("invariant 4 becomes a number (Phase 4)", () => {
  const pairs = buildPairs(RAW);

  it("open demands with no next step is published", () => {


    const cost = pairs.find((p) => p.chave === "custo_humano")!;
    expect(cost.danos.map((d) => d.chave)).toContain("demandas_sem_proximo_passo");
  });

  it("the note says about open QUANTAS — 6 alone means nothing", () => {
    const d = pairs
      .find((p) => p.chave === "custo_humano")!
      .danos.find((x) => x.chave === "demandas_sem_proximo_passo")!;
    expect(d.valor).toBe(6);
    expect(d.nota).toContain("18");
  });

  it("insistence declares its OWN denominator, smaller than the total", () => {


    const d = pairs
      .find((p) => p.chave === "conversao")!
      .danos.find((x) => x.chave === "insistencia_media")!;
    expect(d.nota).toContain("25");
  });
});

describe("repeat and wait (Phase 3)", () => {
  const pairs = buildPairs(RAW);

  it("the question is damage from AUTOMATION — responding is not solving", () => {
    const automation = pairs.find((p) => p.chave === "automacao")!;
    expect(automation.danos.map((d) => d.chave)).toContain("taxa_de_repergunta");
  });

  it("the fee is for the questions THAT HAVE BEEN ANSWERED, not for all", () => {


    expect(repeatQuestionRate(RAW.cliente)).toBeCloseTo(0.14, 6);
  });

  it("the label declares that it is PISO — the lexical layer subcounts on purpose", () => {


    const damage = pairs
      .find((p) => p.chave === "automacao")!
      .danos.find((d) => d.chave === "taxa_de_repergunta")!;
    expect(damage.nota).toMatch(/Floor/i);
    expect(damage.nota).toMatch(/Only counts the near-literal repeated question — rephrased in other words, it escapes this metric\./i);
  });

  it("waiting in silence is a HUMAN COST and brings the ruler on the label", () => {
    const damage = pairs
      .find((p) => p.chave === "custo_humano")!
      .danos.find((d) => d.chave === "taxa_de_espera_calada")!;
    expect(damage.rotulo).toContain("4h");
    expect(silentWaitRate(RAW.cliente)).toBeCloseTo(0.05, 6);
  });

  it("org without answered question does not report '0% response'", () => {
    expect(repeatQuestionRate({ ...RAW.cliente, reperguntas: 0, perguntas_com_resposta: 0 })).toBeNull();
    expect(silentWaitRate({ ...RAW.cliente, esperas_caladas: 0, esperas_medidas: 0 })).toBeNull();
  });
});

describe("flattering zero — absence of data is null, never 0", () => {
  it("reason returns null when the denominator is zero", () => {
    expect(ratio(0, 0)).toBeNull();
    expect(ratio(5, 0)).toBeNull();
  });

  it("reason returns null for non-finite input", () => {
    expect(ratio(Number.NaN, 10)).toBeNull();
    expect(ratio(10, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("org without any submissions does not report '0% outline'", () => {
    const empty = {
      ...RAW.empresa,
      envios_por_ia: 0,
      envios_por_automacao: 0,
      envios_por_integracao: 0,
      envios_humano_no_sistema: 0,
      envios_humano_fora: 0,
    };
    expect(workaroundRate(empty)).toBeNull();
    expect(automationRate(empty)).toBeNull();
    expect(formatMeasurement({ chave: "x", rotulo: "x", valor: null, unidade: "razao" })).toBe("—");
  });

  it("org without measured execution does not report '0 vetoes per execution'", () => {
    expect(vetoesPerExecution({ ...RAW.empresa, vetos: 0, execucoes_medidas: 0 })).toBeNull();
  });
});

describe("derived calculations", () => {
  it("contour rate is about HUMAN responses, not the total", () => {


    expect(workaroundRate(RAW.empresa)).toBeCloseTo(0.25, 6);
  });

  it("automation rate includes the contour in the denominator", () => {


    expect(automationRate(RAW.empresa)).toBeCloseTo(0.6, 6);
    const withoutOutline = ratio(
      RAW.empresa.envios_por_ia,
      RAW.empresa.envios_por_ia + RAW.empresa.envios_humano_no_sistema,
    );
    expect(withoutOutline).not.toBeCloseTo(automationRate(RAW.empresa)!, 6);
  });

  it("vetoes by execution uses measured executions as the denominator", () => {
    expect(vetoesPerExecution(RAW.empresa)).toBeCloseTo(18 / 120, 6);
  });
});

describe("formatting", () => {
  it("ratio becomes percentage", () => {
    expect(formatMeasurement({ chave: "x", rotulo: "x", valor: 0.25, unidade: "razao" })).toBe("25.0%");
  });

  it("count is integer", () => {
    expect(formatMeasurement({ chave: "x", rotulo: "x", valor: 12, unidade: "contagem" })).toBe("12");
  });

  it("average keeps a home — 2.5 returns is not 3", () => {
    expect(formatMeasurement({ chave: "x", rotulo: "x", valor: 2.5, unidade: "media" })).toBe("2.5");
  });

  it.each([
    [45, "45s"],
    [900, "15min"],
    [3600, "1h"],
    [7200, "2h"],
    [5400, "1h 30min"],
  ])("duration of %is is %s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe("repeat after passing — the feedback loop", () => {
  const pairs = buildPairs(RAW);
  const automation = pairs.find((p) => p.chave === "automacao")!;
  const measurement = automation.danos.find((d) => d.chave === "repeticao_pos_passagem");

  it("is published in the AUTOMATION page, next to the passages for human", () => {
    expect(measurement, "a medida do laço sumiu do par `automacao`").toBeDefined();
    const keys = automation.danos.map((d) => d.chave);
    expect(keys).toContain("pedidos_de_humano");
  });

  it("is a RATIO calculated on the edge: 4 out of 10", () => {
    expect(measurement!.unidade).toBe("razao");
    expect(measurement!.valor).toBeCloseTo(0.4, 6);
  });

  it("without passage in which the customer spoke again, the number is `—`, never 0%", () => {
    const empty = buildPairs({
      ...RAW,
      cliente: { ...RAW.cliente, repeticao_pos_passagem: 0, passagens_medidas: 0 },
    });
    const withoutDado = empty
      .find((p) => p.chave === "automacao")!
      .danos.find((d) => d.chave === "repeticao_pos_passagem")!;
    expect(withoutDado.valor).toBeNull();
    expect(formatMeasurement(withoutDado)).toBe("—");
  });

  it("the note has the numerator, the denominator and the RULER — number without a ruler does not compare", () => {
    expect(measurement!.nota).toContain("4");
    expect(measurement!.nota).toContain("10");
    expect(measurement!.nota).toContain("Threshold of 0.7");
    expect(measurement!.nota).toMatch(/24h/);
  });

  it("the note states that two papers see different numbers — and this is in good faith", () => {
    expect(measurement!.nota).toMatch(/own/);
  });
});

describe("the automation number (#652)", () => {
  it("`envios_por_automacao` is published on the dashboard, under Containment", () => {
    const containment = buildPairs(RAW).find((p) => p.chave === "contencao");
    expect(containment, "Contenção sumiu do painel").toBeDefined();
    const measurement = containment!.danos.find((d) => d.chave === "envios_por_automacao");
    expect(
      measurement,
      "o payload traz `envios_por_automacao` e o painel não mostra: a org com automação vê o 'por IA' cair sem explicação na tela",
    ).toBeDefined();
    expect(measurement!.valor).toBe(150);
    expect(measurement!.unidade).toBe("contagem");
    expect(formatMeasurement(measurement!)).toContain("150");
  });

  it("`envios_por_integracao` is published on the dashboard, under Containment", () => {
    const containment = buildPairs(RAW).find((p) => p.chave === "contencao");
    const measurement = containment!.danos.find((d) => d.chave === "envios_por_integracao");
    expect(
      measurement,
      "o payload traz `envios_por_integracao` e o painel não mostra: a org com integração vê o 'por IA' cair sem explicação na tela",
    ).toBeDefined();
    expect(measurement!.valor).toBe(75);
    expect(measurement!.unidade).toBe("contagem");
    expect(formatMeasurement(measurement!)).toContain("75");
  });

  it("agent number is not inflated by automation", () => {
    const containment = buildPairs(RAW).find((p) => p.chave === "contencao")!;
    expect(containment.eficiencia.valor).toBe(600);
    expect(automationRate(RAW.empresa)).toBeCloseTo(0.6, 6);
  });
});
