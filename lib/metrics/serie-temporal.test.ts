import { describe, expect, it } from "vitest";

import {
  agregarGanhos,
  granularidadeValida,
  totalDeGanhos,
  type FechamentoDeGanho,
} from "./serie-temporal";


function won(when: string): FechamentoDeGanho {
  return { closed_at: when };
}

const WINDOW_OF_DAYS = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-06T00:00:00.000Z" };

const WINDOW_OF_WEEKS = { from: "2026-09-28T00:00:00.000Z", to: "2026-10-19T00:00:00.000Z" };
const WINDOW_OF_MONTHS = { from: "2026-08-01T00:00:00.000Z", to: "2026-11-01T00:00:00.000Z" };

describe("the série temporal of ganhos", () => {
  it("⭐ the baldes of the day: each day of the janela, with zero where nãthe houve ganho, in ordem of data, and the soma é the total", () => {
    const buckets = agregarGanhos(
      [
        won("2026-10-01T09:00:00.000Z"),
        won("2026-10-01T18:30:00.000Z"),
        won("2026-10-03T11:00:00.000Z"),
        won("2026-10-05T23:59:59.000Z"),
      ],
      WINDOW_OF_DAYS,
      "dia",
      "UTC",
    );


    expect(buckets.map((b) => b.balde)).toEqual([
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
      "2026-10-04",
      "2026-10-05",
    ]);
    expect(buckets.map((b) => b.ganhos)).toEqual([2, 0, 1, 0, 1]);


    expect(totalDeGanhos(buckets)).toBe(4);
  });

  it("the balde without ganho aparece with zero in vez of sumir", () => {


    const buckets = agregarGanhos(
      [won("2026-08-10T10:00:00.000Z"), won("2026-10-20T10:00:00.000Z")],
      WINDOW_OF_MONTHS,
      "mes",
      "UTC",
    );
    const stopped = buckets.find((b) => b.balde === "2026-09");
    expect(stopped, "o mês parado sumiu da série").toBeDefined();
    expect(stopped?.ganhos).toBe(0);
  });

  it("ganho fora of the janela nãthe enters in the conta (janela semiaberta)", () => {
    const buckets = agregarGanhos(
      [
        won("2026-09-30T23:59:59.000Z"),
        won("2026-10-06T00:00:00.000Z"),
        won("2026-10-02T12:00:00.000Z"),
      ],
      WINDOW_OF_DAYS,
      "dia",
      "UTC",
    );

    expect(totalDeGanhos(buckets)).toBe(1);
  });

  it("agrupa by semana, with the semana parada in the zero, and the soma continues being the total", () => {
    const buckets = agregarGanhos(
      [won("2026-09-30T10:00:00.000Z"), won("2026-10-14T10:00:00.000Z")],
      WINDOW_OF_WEEKS,
      "semana",
      "UTC",
    );
    expect([...buckets.map((b) => b.balde)].sort()).toEqual([
      "2026-09-28",
      "2026-10-05",
      "2026-10-12",
    ]);
    expect(buckets.find((b) => b.balde === "2026-10-05")?.ganhos).toBe(0);
    expect(totalDeGanhos(buckets)).toBe(2);
  });

  it("agrupa by mês, with the mês parado in the zero, and the soma continues being the total", () => {
    const buckets = agregarGanhos(
      [won("2026-08-10T10:00:00.000Z"), won("2026-10-20T10:00:00.000Z")],
      WINDOW_OF_MONTHS,
      "mes",
      "UTC",
    );
    expect([...buckets.map((b) => b.balde)].sort()).toEqual(["2026-08", "2026-09", "2026-10"]);
    expect(buckets.find((b) => b.balde === "2026-09")?.ganhos).toBe(0);
    expect(totalDeGanhos(buckets)).toBe(2);
  });

  it("without ganho none the série still mostra the baldes of the janela, all in zero", () => {
    const buckets = agregarGanhos([], WINDOW_OF_MONTHS, "mes", "UTC");
    expect(buckets).toHaveLength(3);
    expect(buckets.every((b) => b.ganhos === 0)).toBe(true);
    expect(totalDeGanhos(buckets)).toBe(0);

    expect(totalDeGanhos(agregarGanhos(null, WINDOW_OF_MONTHS, "mes", "UTC"))).toBe(0);
    expect(totalDeGanhos(agregarGanhos(undefined, WINDOW_OF_MONTHS, "mes", "UTC"))).toBe(0);
  });

  it("granularidade inválida é recusada, in the conta and in the tipo", () => {
    expect(granularidadeValida("dia")).toBe(true);
    expect(granularidadeValida("semana")).toBe(true);
    expect(granularidadeValida("mes")).toBe(true);
    expect(granularidadeValida("trimestre")).toBe(false);
    expect(granularidadeValida("")).toBe(false);
    expect(granularidadeValida(null)).toBe(false);
    expect(() => agregarGanhos([], WINDOW_OF_DAYS, "trimestre", "UTC")).toThrow(/Granularity/i);
  });

  it("data ilegível in the negócio é ignorada, NEVER vira balde inventado", () => {
    const buckets = agregarGanhos(
      [{ closed_at: "não é data" }, { closed_at: null }, won("2026-10-01T10:00:00.000Z")],
      WINDOW_OF_DAYS,
      "dia",
      "UTC",
    );
    expect(totalDeGanhos(buckets)).toBe(1);
  });
});

describe("the baldes viram in the fuso of the organizaçãthe, nãthe in UTC", () => {
  const SP = "America/Sao_Paulo";

  it("⭐ the ganho of the 23h30 of Sãthe Paulo cai in the day local, and the janela local rende só the days locais", () => {

    const window = { from: "2026-10-21T03:00:00.000Z", to: "2026-10-23T03:00:00.000Z" };
    const buckets = agregarGanhos([won("2026-10-21T23:30:00-03:00")], window, "dia", SP);
    expect(buckets).toEqual([
      { balde: "2026-10-21", ganhos: 1 },
      { balde: "2026-10-22", ganhos: 0 },
    ]);

    const atUtc = agregarGanhos([won("2026-10-21T23:30:00-03:00")], window, "dia", "UTC");
    expect(atUtc.find((b) => b.ganhos === 1)?.balde).toBe("2026-10-22");
  });

  it("the semana vira in the segunda local: domingo 23h30 stays in the semana that termina", () => {

    const window = { from: "2026-10-19T03:00:00.000Z", to: "2026-11-02T03:00:00.000Z" };
    const buckets = agregarGanhos([won("2026-10-25T23:30:00-03:00")], window, "semana", SP);
    expect(buckets).toEqual([
      { balde: "2026-10-19", ganhos: 1 },
      { balde: "2026-10-26", ganhos: 0 },
    ]);
  });

  it("the mês vira in the day 1º local: 31/10 23h30 stays in outubro", () => {
    const window = { from: "2026-10-01T03:00:00.000Z", to: "2026-12-01T03:00:00.000Z" };
    const buckets = agregarGanhos([won("2026-10-31T23:30:00-03:00")], window, "mes", SP);
    expect(buckets).toEqual([
      { balde: "2026-10", ganhos: 1 },
      { balde: "2026-11", ganhos: 0 },
    ]);
  });
});
