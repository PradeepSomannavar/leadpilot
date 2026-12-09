import { describe, expect, it } from "vitest";

import { formatDollarsPerMillion } from "./preco-do-modelo";


const plan = (s: string | null) => s?.replace(/ /g, " ") ?? null;

describe("formatarDolaresPorMilhao — dollar cents per million become dollars", () => {
  it("10 cents per million means US$ 0,10, not '10'", () => {
    expect(plan(formatDollarsPerMillion(10, "pt-BR"))).toBe("US$ 0,10");
    expect(plan(formatDollarsPerMillion(50, "pt-BR"))).toBe("US$ 0,50");
  });

  it("an expensive model exceeds one dollar without losing the calculation", () => {
    expect(plan(formatDollarsPerMillion(1500, "pt-BR"))).toBe("US$ 15,00");
  });

  it("follows the screen language", () => {
    expect(plan(formatDollarsPerMillion(1500, "en"))).toBe("$15.00");
  });

  it("a fractional cent is not rounded to zero", () => {
    expect(plan(formatDollarsPerMillion(1.5, "pt-BR"))).toBe("US$ 0,015");
  });

  it("zero is truly free and remains a number", () => {
    expect(plan(formatDollarsPerMillion(0, "pt-BR"))).toBe("US$ 0,00");
  });

  it("unknown price is null, never free", () => {
    expect(formatDollarsPerMillion(null, "pt-BR")).toBeNull();
    expect(formatDollarsPerMillion(undefined, "pt-BR")).toBeNull();
    expect(formatDollarsPerMillion(Number.NaN, "pt-BR")).toBeNull();
    expect(formatDollarsPerMillion(-1, "pt-BR")).toBeNull();
  });
});
