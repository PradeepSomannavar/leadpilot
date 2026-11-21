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

  it("pula o número já ocupado", () => {
    expect(nomeDaCopia("A", ["A (cópia)", "A (cópia 2)", "A (cópia 4)"])).toBe("A (copy 3)");
  });

  it("nunca passa de 80 caracteres, mesmo com original no teto", () => {
    const longo = "x".repeat(MAX_FOLLOWUP_FLOW_NAME);
    const nome = nomeDaCopia(longo, []);
    expect(nome.length).toBeLessThanOrEqual(MAX_FOLLOWUP_FLOW_NAME);
    expect(nome.endsWith(" (copy)")).toBe(true);
  });

  it("a legacy copy name stays in the same lineage", () => {
    expect(
      nomeDaCopia("Carrinho abandonado (cópia)", [
        "Carrinho abandonado",
        "Carrinho abandonado (cópia)",
      ]),
    ).toBe("Carrinho abandonado (copy 2)");
  });

  it("teto configurável: a mesma régua serve o agente, cujo nome vai até 120", () => {
    const longo = "x".repeat(120);
    const nome = nomeDaCopia(longo, [], { teto: 120 });
    expect(nome.length).toBe(120);
    expect(nome.endsWith(" (copy)")).toBe(true);
    const segunda = nomeDaCopia(nome, [nome], { teto: 120 });
    expect(segunda.length).toBe(120);
    expect(segunda.endsWith(" (copy 2)")).toBe(true);
  });

  it("o corte no teto não parte um emoji ao meio", () => {
    // 111 + o emoji (2 unidades UTF-16) + " (cópia)" (8) = 121 > 120: o corte cai
    // no meio do emoji. Meia letra é JSON que o Postgres recusa no INSERT.
    const nome = nomeDaCopia("a".repeat(111) + "😀", [], { teto: 120 });
    expect(nome).toBe("a".repeat(111) + "😀 (copy)");
  });

  it("an empty original flow gets the default copy name", () => {
    expect(nomeDaCopia("   ", [])).toBe("Flow (copy)");
  });

  it("cópia numerada de nome longo também cabe na coluna", () => {
    const longo = "y".repeat(MAX_FOLLOWUP_FLOW_NAME);
    const primeira = nomeDaCopia(longo, []);
    const segunda = nomeDaCopia(longo, [primeira]);
    expect(segunda.length).toBeLessThanOrEqual(MAX_FOLLOWUP_FLOW_NAME);
    expect(segunda).not.toBe(primeira);
  });
});
