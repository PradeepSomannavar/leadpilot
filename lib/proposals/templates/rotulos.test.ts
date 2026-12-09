// lib/proposals/templates/rotulos.test.ts
import { describe, expect, it } from "vitest";
import { BASE_TEMPLATES } from "./catalogo-base";
import { TEMPLATE_LABEL } from "./rotulos";

describe("ROTULO_DO_MODELO — every model of the catálogo tem rótulo amigável", () => {
  it("the duas listas of chaves sãthe exatamente iguais", () => {
    const keysOfCatalog = Object.keys(BASE_TEMPLATES).sort();
    const keysOfLabels = Object.keys(TEMPLATE_LABEL).sort();
    expect(keysOfLabels).toEqual(keysOfCatalog);
  });

  it("none rótulo é vazio", () => {
    for (const label of Object.values(TEMPLATE_LABEL)) {
      expect(label.trim().length).toBeGreaterThan(0);
    }
  });
});
