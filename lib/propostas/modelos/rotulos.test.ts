// lib/propostas/modelos/rotulos.test.ts
import { describe, expect, it } from "vitest";
import { MODELOS_BASE } from "./catalogo-base";
import { ROTULO_DO_MODELO } from "./rotulos";

describe("ROTULO_DO_MODELO — every model of the catálogo tem rótulo amigável", () => {
  it("the duas listas of chaves sãthe exatamente iguais", () => {
    const keysOfCatalog = Object.keys(MODELOS_BASE).sort();
    const keysOfLabels = Object.keys(ROTULO_DO_MODELO).sort();
    expect(keysOfLabels).toEqual(keysOfCatalog);
  });

  it("none rótulo é vazio", () => {
    for (const label of Object.values(ROTULO_DO_MODELO)) {
      expect(label.trim().length).toBeGreaterThan(0);
    }
  });
});
