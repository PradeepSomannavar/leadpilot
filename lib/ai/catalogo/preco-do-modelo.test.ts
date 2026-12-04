import { describe, expect, it } from "vitest";

import { formatarDolaresPorMilhao } from "./preco-do-modelo";


const plan = (s: string | null) => s?.replace(/ /g, " ") ?? null;

describe("formatarDolaresPorMilhao — dollar cents per million become dollars", () => {
  it("10 cents per million means US$ 0,10, not '10'", () => {
    expect(plan(formatarDolaresPorMilhao(10, "pt-BR"))).toBe("US$ 0,10");
    expect(plan(formatarDolaresPorMilhao(50, "pt-BR"))).toBe("US$ 0,50");
  });

  it("an expensive model exceeds one dollar without losing the calculation", () => {
    expect(plan(formatarDolaresPorMilhao(1500, "pt-BR"))).toBe("US$ 15,00");
  });

  it("follows the screen language", () => {
    expect(plan(formatarDolaresPorMilhao(1500, "en"))).toBe("$15.00");
  });

  it("a fractional cent is not rounded to zero", () => {
    expect(plan(formatarDolaresPorMilhao(1.5, "pt-BR"))).toBe("US$ 0,015");
  });

  it("zero is truly free and remains a number", () => {
    expect(plan(formatarDolaresPorMilhao(0, "pt-BR"))).toBe("US$ 0,00");
  });

  it("unknown price is null, never free", () => {
    expect(formatarDolaresPorMilhao(null, "pt-BR")).toBeNull();
    expect(formatarDolaresPorMilhao(undefined, "pt-BR")).toBeNull();
    expect(formatarDolaresPorMilhao(Number.NaN, "pt-BR")).toBeNull();
    expect(formatarDolaresPorMilhao(-1, "pt-BR")).toBeNull();
  });
});
