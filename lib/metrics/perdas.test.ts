import { describe, it, expect } from "vitest";

import { agruparPerdas, type PerdaLinha } from "./perdas";

function row(partial: Partial<PerdaLinha>): PerdaLinha {
  return {
    lost_reason: null,
    lost_from_stage_id: null,
    value_cents: null,
    currency: null,
    ...partial,
  };
}

describe("agruparPerdas (#1537)", () => {
  it("agrupa by reason and by the categoria resolvida in the funil", () => {
    const rows = [
      row({ lost_reason: "price", pipeline_id: "f1" }),
      row({ lost_reason: "price", pipeline_id: "f1" }),
      row({ lost_reason: "Não tinha o perfil", pipeline_id: "f1" }),
    ];
    const report = agruparPerdas(rows, {
      settingsPorFunil: {
        f1: { lost_reasons: [{ label: "Não tinha o perfil", categoria: "Mérito" }] },
      },
    });

    expect(report.porMotivo).toEqual([
      { chave: "price", quantidade: 2 },
      { chave: "Não tinha o perfil", quantidade: 1 },
    ]);
    expect(report.porCategoria).toEqual([
      { chave: "Nós", quantidade: 2 },
      { chave: "Mérito", quantidade: 1 },
    ]);
    expect(report.total).toBe(3);
  });

  it("the MESMA categoria pode ser resolvida funil the funil (pipeline_id importa)", () => {
    const rows = [
      row({ lost_reason: "Price", pipeline_id: "f1" }),
      row({ lost_reason: "Price", pipeline_id: "f2" }),
    ];
    const report = agruparPerdas(rows, {
      settingsPorFunil: {
        f1: { lost_reasons: [{ label: "Price", categoria: "Concorrência" }] },
        f2: { lost_reasons: ["Price"] },
      },
    });


    expect(report.porCategoria).toEqual([
      { chave: "Concorrência", quantidade: 1 },
      { chave: "No category", quantidade: 1 },
    ]);
  });

  it("transferência between funis nãthe enters in the relatório nem in the total (0266)", () => {
    const report = agruparPerdas([
      row({ lost_reason: "moved_to_another_pipeline", value_cents: 500, currency: "BRL" }),
      row({ lost_reason: "price", value_cents: 100, currency: "BRL" }),
    ]);
    expect(report.total).toBe(1);
    expect(report.porMotivo).toEqual([{ chave: "price", quantidade: 1 }]);
    expect(report.porMoeda).toEqual([{ moeda: "BRL", quantidade: 1, valor_cents: 100 }]);
  });

  it("without reason and without categoria viram rótulos honestos, nãthe some of the soma", () => {
    const report = agruparPerdas([row({})], {});
    expect(report.porMotivo).toEqual([{ chave: "No reason recorded", quantidade: 1 }]);
    expect(report.porCategoria).toEqual([{ chave: "No category", quantidade: 1 }]);
    expect(report.porEtapa).toEqual([{ chave: "Unknown stage", quantidade: 1 }]);
  });

  it("valor NEVER mistura moedas: each balde é the of the própria moeda", () => {
    const rows = [
      row({ lost_reason: "price", value_cents: 120_00, currency: "BRL" }),
      row({ lost_reason: "price", value_cents: 90_00, currency: "USD" }),
      row({ lost_reason: "price", value_cents: 40_00, currency: null }),
      row({ lost_reason: "price", value_cents: 10_00, currency: "BRL" }),
    ];
    const report = agruparPerdas(rows, {});

    expect(report.porMoeda).toEqual([
      { moeda: "BRL", quantidade: 2, valor_cents: 130_00 },
      { moeda: "USD", quantidade: 1, valor_cents: 90_00 },
      { moeda: "no currency", quantidade: 1, valor_cents: 40_00 },
    ]);

    expect(Object.keys(report)).not.toContain("valor_total");
  });

  it("the etapa of saíof the vira name when existe and id when the name nãthe veio", () => {
    const report = agruparPerdas(
      [
        row({ lost_from_stage_id: "s1" }),
        row({ lost_from_stage_id: "s1" }),
        row({ lost_from_stage_id: "s2" }),
      ],
      { etapas: { s1: "Sent proposal" } },
    );
    expect(report.porEtapa).toEqual([
      { chave: "Sent proposal", quantidade: 2 },
      { chave: "s2", quantidade: 1 },
    ]);
  });

  it("ordena of the maior for the menor, with desempate alfabético estável", () => {
    const report = agruparPerdas(
      [row({ lost_reason: "b" }), row({ lost_reason: "a" }), row({ lost_reason: "b" })],
      {},
    );
    expect(report.porMotivo.map((c) => c.chave)).toEqual(["b", "a"]);
  });
});
