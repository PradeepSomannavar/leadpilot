import { describe, expect, it } from "vitest";

import { MAX_FOLLOWUP_FLOW_NAME, nomeDaCopia } from "./nome-da-copia";

describe("nomeDaCopia", () => {
  it("first copy gets the English copy suffix", () => {
    expect(nomeDaCopia("Abandoned cart", [])).toBe("Abandoned cart (copy)");
  });

  it("second copy gets a number and still respects names stored with the legacy suffix", () => {
    expect(nomeDaCopia("Carrinho abandonado", ["Carrinho abandonado (cópia)"])).toBe(
      "Carrinho abandonado (copy 2)",
    );
  });

  it("skips occupied numbers", () => {
    expect(nomeDaCopia("A", ["A (cópia)", "A (cópia 2)", "A (cópia 4)"])).toBe("A (copy 3)");
  });

  it("never exceeds 80 characters even with capped originals", () => {
    const long = "x".repeat(MAX_FOLLOWUP_FLOW_NAME);
    const name = nomeDaCopia(long, []);
    expect(name.length).toBeLessThanOrEqual(MAX_FOLLOWUP_FLOW_NAME);
    expect(name.endsWith(" (copy)")).toBe(true);
  });

  it("a legacy copy name stays in the same lineage", () => {
    expect(
      nomeDaCopia("Carrinho abandonado (cópia)", [
        "Carrinho abandonado",
        "Carrinho abandonado (cópia)",
      ]),
    ).toBe("Carrinho abandonado (copy 2)");
  });

  it("configurable cap also supports 120-character agent names", () => {
    const longLocal = "x".repeat(120);
    const nameLocal = nomeDaCopia(longLocal, [], { teto: 120 });
    expect(nameLocal.length).toBe(120);
    expect(nameLocal.endsWith(" (copy)")).toBe(true);
    const second = nomeDaCopia(nameLocal, [nameLocal], { teto: 120 });
    expect(second.length).toBe(120);
    expect(second.endsWith(" (copy 2)")).toBe(true);
  });

  it("truncation never splits emoji", () => {


    const nameLocal2 = nomeDaCopia("a".repeat(111) + "😀", [], { teto: 120 });
    expect(nameLocal2).toBe("a".repeat(111) + "😀 (copy)");
  });

  it("an empty original flow gets the default copy name", () => {
    expect(nomeDaCopia("   ", [])).toBe("Flow (copy)");
  });

  it("numbered copies of long names still fit columns", () => {
    const longLocal2 = "y".repeat(MAX_FOLLOWUP_FLOW_NAME);
    const first = nomeDaCopia(longLocal2, []);
    const secondLocal = nomeDaCopia(longLocal2, [first]);
    expect(secondLocal.length).toBeLessThanOrEqual(MAX_FOLLOWUP_FLOW_NAME);
    expect(secondLocal).not.toBe(first);
  });
});
