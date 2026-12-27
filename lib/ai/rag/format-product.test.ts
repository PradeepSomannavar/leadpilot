import { describe, expect, it } from "vitest";

import { formatProductForRag, type NuvemshopProduct } from "./format-product";



const fromApi: NuvemshopProduct = {
  id: "378140699",
  name: { pt: "Camiseta Básica Algodão" },
  description: { pt: "<p>Malha <strong>100%</strong> algodão.</p>" },
  variants: [{ price: "59.90", sku: "DEMO-001" }],
  categories: [{ name: { pt: "Camisetas" } }],
  permalink: "https://loja.exemplo/produtos/camiseta",
};

describe("formatProductForRag — product as Nuvemshop sends it", () => {
  it("reads the localized description and strips HTML", () => {
    const text = formatProductForRag(fromApi);
    expect(text).toContain("Produto: Camiseta Básica Algodão");
    expect(text).toContain("Description: Malha 100% algodão.");
    expect(text).toContain("Price: R$ 59.90, SKU: DEMO-001");
    expect(text).toContain("Categorias: Camisetas");
  });

  it("a product without a description (empty language) does not break the whole source", () => {
    const text = formatProductForRag({ ...fromApi, description: { pt: "" } });
    expect(text).toContain("Description: N/A");
  });

  it("null description becomes N/A", () => {
    expect(formatProductForRag({ ...fromApi, description: null })).toContain("Description: N/A");
  });

  it("a Spanish-only store uses the available language", () => {
    const text = formatProductForRag({
      ...fromApi,
      name: { es: "Camiseta Básica" },
      description: { es: "Algodón" },
    });
    expect(text).toContain("Produto: Camiseta Básica");
    expect(text).toContain("Description: Algodón");
  });

  it("plain text remains accepted", () => {
    const text = formatProductForRag({ ...fromApi, name: "Boné", description: "<b>Aba curva</b>" });
    expect(text).toContain("Produto: Boné");
    expect(text).toContain("Description: Aba curva");
  });
});
