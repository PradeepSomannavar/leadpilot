import { describe, it, expect } from "vitest";

import {
  categoriaDoMotivo,
  motivosComCategoriaDoFunil,
  motivosDaCategoria,
  motivosDoFunil,
} from "./motivos-de-perda-do-funil";
import { recusaDeMotivoForaDoVocabulario } from "./motivo-da-perda";

describe("motivosComCategoriaDoFunil (#1537)", () => {
  it("reads plain text and object in SAME list without migration", () => {
    const settings = {
      lost_reasons: ["Adiou", { label: "Não tinha o perfil", categoria: "Mérito" }],
    };
    expect(motivosComCategoriaDoFunil(settings)).toEqual([
      { valor: "Adiou" },
      { valor: "Não tinha o perfil", categoria: "Mérito" },
    ]);

    expect(motivosDoFunil(settings)).toEqual(["Adiou", "Não tinha o perfil"]);
  });

  it("missing `lost_reasons` or non-array returns empty list, never exception", () => {
    expect(motivosComCategoriaDoFunil(null)).toEqual([]);
    expect(motivosComCategoriaDoFunil(undefined)).toEqual([]);
    expect(motivosComCategoriaDoFunil({})).toEqual([]);
    expect(motivosComCategoriaDoFunil({ lost_reasons: "Price" })).toEqual([]);
  });

  it("dirty item does not break good ones: missing label drops object, empty category stays on reason only", () => {
    const settings = {
      lost_reasons: [
        { categoria: "Client" },
        { label: "   " },
        { label: "Cliente sombra", categoria: "" },
        "Price",
      ],
    };
    expect(motivosComCategoriaDoFunil(settings)).toEqual([
      { valor: "Cliente sombra" },
      { valor: "Price" },
    ]);
  });

  it("deduplicates by trimmed label and preserves text AS STORED", () => {
    const settings = { lost_reasons: ["Price", "Price"] };
    expect(motivosComCategoriaDoFunil(settings)).toEqual([{ valor: "Price" }]);
  });

  it("label above PATCH cap stays out", () => {
    expect(motivosComCategoriaDoFunil({ lost_reasons: ["x".repeat(81)] })).toEqual([]);
  });
});

describe("categoriaDoMotivo (#1537)", () => {
  it("PIPELINE category overrides canonical default", () => {
    const settings = { lost_reasons: [{ label: "price", categoria: "Concorrência" }] };
    expect(categoriaDoMotivo("price", settings)).toBe("Concorrência");
  });

  it("canonical reason registered as PLAIN TEXT inherits default", () => {
    expect(categoriaDoMotivo("price", { lost_reasons: ["price"] })).toBe("Nós");
    expect(categoriaDoMotivo("no_response", {})).toBe("Ausência");
    expect(categoriaDoMotivo("cancelled_by_customer", null)).toBe("Client");
  });

  it("`other` and invented reasons remain uncategorized: no invented facts", () => {
    expect(categoriaDoMotivo("other", {})).toBeUndefined();
    expect(categoriaDoMotivo("motivo_do_operador", { lost_reasons: ["motivo_do_operador"] })).toBeUndefined();
    expect(categoriaDoMotivo("", {})).toBeUndefined();
    expect(categoriaDoMotivo("   ", {})).toBeUndefined();
  });

  it("system reason gets no category: transfer is not loss", () => {
    expect(categoriaDoMotivo("moved_to_another_pipeline", {})).toBeUndefined();
  });
});

describe("motivosDaCategoria (#1537) — category filter becomes label list", () => {
  it("combines product defaults with registered pipeline reasons", () => {
    const allowedItems = motivosDaCategoria(
      [{ settings: { lost_reasons: [{ label: "Sem perfil", categoria: "Nós" }] } }],
      "Nós",
    );
    expect(allowedItems).toContain("price");
    expect(allowedItems).toContain("product_unavailable");
    expect(allowedItems).toContain("Sem perfil");
    expect(allowedItems).not.toContain("no_response");
  });

  it("without pipelines only defaults answer", () => {
    expect(motivosDaCategoria([], "Ausência")).toEqual(["no_response"]);
  });

  it("empty or unknown category returns empty list: filter matches nothing", () => {
    expect(motivosDaCategoria([], "")).toEqual([]);
    expect(motivosDaCategoria([], "Inexistente")).toEqual([]);
  });
});

describe("recusaDeMotivoForaDoVocabulario accepts categorized reason (#1537)", () => {
  const settingsOfPipeline = {
    lost_reasons: ["Adiou", { label: "Não tinha o perfil", categoria: "Mérito" }],
  };

  it("object label accepted as trigger accepts it", () => {
    expect(
      recusaDeMotivoForaDoVocabulario({ motivo: "Não tinha o perfil", settingsDoFunil: settingsOfPipeline }),
    ).toBeNull();
    expect(recusaDeMotivoForaDoVocabulario({ motivo: "Adiou", settingsDoFunil: settingsOfPipeline })).toBeNull();
  });

  it("unlisted reason still rejected", () => {
    expect(recusaDeMotivoForaDoVocabulario({ motivo: "Mérito", settingsDoFunil: settingsOfPipeline })?.codigo).toBe(
      "lost_reason_invalid",
    );
  });
});
