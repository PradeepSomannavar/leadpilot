import { describe, expect, it } from "vitest";

import { type NegocioComValor, separarValoresDoPeriodo } from "./valores-do-periodo";

const WINDOW = { from: "2026-09-01T00:00:00.000Z", to: "2026-10-01T00:00:00.000Z" };

function won(partial: Partial<NegocioComValor> = {}): NegocioComValor {
  return {
    status: "won",
    closed_at: "2026-09-10T12:00:00.000Z",
    currency: "BRL",
    value_cents: null,
    recurring_value_cents: null,
    recurring_period: null,
    ...partial,
  };
}

describe("separarValoresDoPeriodo", () => {
  it("returns the duas parcelas SEPARADAS: 3.000 of único and 500 of recorrência nova", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [
        won({ value_cents: 300000, recurring_value_cents: 50000, recurring_period: "monthly" }),
        won({ value_cents: null }),
      ],
    });

    expect(values.unico.centavos).toBe(300000);
    expect(values.unico.negocios).toBe(2);
    expect(values.recorrente_mensal.centavos).toBe(50000);
    expect(values.recorrente_mensal.negocios).toBe(1);
    expect(values.negocios_com_recorrencia).toBe(1);

    expect(values).not.toHaveProperty("total");
    expect(values).not.toHaveProperty("total_centavos");
    expect(Object.values(values.unico)).not.toContain(350000);
  });

  it("recorrente without periodicidade nasce MENSAL (the régua of the fatia 1)", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [won({ recurring_value_cents: 50000, recurring_period: null })],
    });
    expect(values.recorrente_mensal.centavos).toBe(50000);
  });

  it("periodicidade that the v1 nãthe conhece nãthe é somada how if fosse mensal", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [won({ recurring_value_cents: 120000, recurring_period: "yearly" })],
    });
    expect(values.recorrente_mensal.centavos).toBe(0);


    expect(values.negocios_com_recorrencia).toBe(1);
  });

  it("negócio GANHO fora of the janela nãthe conta in none of the duas parcelas", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [
        won({
          closed_at: "2026-08-31T23:59:59.000Z",
          value_cents: 300000,
          recurring_value_cents: 50000,
        }),
        won({
          closed_at: "2026-10-01T00:00:00.000Z",
          value_cents: 999900,
          recurring_value_cents: 99900,
        }),
      ],
    });
    expect(values.unico.centavos).toBe(0);
    expect(values.unico.negocios).toBe(0);
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
  });

  it("open and perdido nãthe contam, same with recorrência preenchida", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [
        won({ status: "open", closed_at: null, value_cents: 100000, recurring_value_cents: 10000 }),
        won({ status: "lost", value_cents: 200000, recurring_value_cents: 20000 }),
      ],
    });
    expect(values.unico.centavos).toBe(0);
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
  });

  it("retrocompatibilidade: without recorrência, the único é the of sempre and the recorrência é zero", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [won({ value_cents: 300000 }), won({ value_cents: 250000 })],
    });
    expect(values.unico.centavos).toBe(550000);
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.recorrente_mensal.negocios).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
    expect(values.moeda).toBe("BRL");
    expect(values.moeda_mista).toBe(false);
  });

  it("moeda diferente NÃthe soma: the topo stays nulo and the corte é by moeda", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [
        won({ currency: "BRL", value_cents: 300000, recurring_value_cents: 50000 }),
        won({ currency: "USD", value_cents: 100000, recurring_value_cents: 20000 }),
      ],
    });
    expect(values.moeda).toBeNull();
    expect(values.moeda_mista).toBe(true);
    expect(values.unico.centavos).toBeNull();
    expect(values.recorrente_mensal.centavos).toBeNull();
    expect(typeof values.nota).toBe("string");
    expect(values.por_moeda).toHaveLength(2);
    const brl = values.por_moeda.find((b) => b.moeda === "BRL")!;
    expect(brl.unico_centavos).toBe(300000);
    expect(brl.recorrente_mensal_centavos).toBe(50000);
  });

  it("the moeda of the organizaçãthe é the reserva when the negócio nãthe traz the própria", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      moedaDaOrganizacao: "PYG",
      negocios: [won({ currency: null, value_cents: 300000 })],
    });
    expect(values.moeda).toBe("PYG");
    expect(values.por_moeda).toHaveLength(1);
  });

  it("reading truncada é PISO declarado, nãthe total silencioso", () => {
    const values = separarValoresDoPeriodo({
      janela: WINDOW,
      negocios: [won({ value_cents: 300000 })],
      truncado: true,
    });
    expect(values.truncado).toBe(true);
    expect(typeof values.nota).toBe("string");
    expect(values.nota).toContain("the parts add up what was read and are a floor, not the period's total.");
  });

  it("janela without ganho none é zero medido, and the base viaja junto", () => {
    const values = separarValoresDoPeriodo({ janela: WINDOW, negocios: [] });
    expect(values.unico).toEqual({ centavos: 0, negocios: 0 });
    expect(values.recorrente_mensal).toEqual({ centavos: 0, negocios: 0 });
    expect(values.por_moeda).toEqual([]);
    expect(values.nota).toBeNull();
    expect(values.base).toContain("WON deals with `closed_at` within the window; the one-time value is `value_cents` and the new recurrence is the monthly `recurring_value_cents`.");
  });
});
