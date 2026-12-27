import { describe, expect, it } from "vitest";

import { InvalidFixedParamsError, readRecipesFromDatabase, recipesToDatabase, validateRecipeFixedParams } from "./instances";


const FIXED_OK = {
  prefixo: "wp_",
  post_type: "imovel",
  campos: [
    { chave: "preco", rotulo: "Selling price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
  ],
  categorias: [],
};

it("round-trips stored English schema keys and enums without translating external data", () => {
  const instance = {
    id: "33333333-3333-4333-8333-333333333333",
    receita: "wordpress-conteudo",
    rotulo: "preco",
    descricao: "",
    fixos: FIXED_OK,
    ativa: true,
  };
  const stored = [{
    id: instance.id,
    recipe: "wordpress_content",
    label: "preco",
    description: "",
    fixed_parameters: {
      prefix: "wp_",
      post_type: "imovel",
      fields: [{ key: "preco", label: "Selling price", meta_key: "preco", type: "price", filter: "maximum" }],
      categories: [],
    },
    active: true,
  }];
  expect(recipesToDatabase([instance])).toEqual(stored);
  expect(readRecipesFromDatabase(stored)).toEqual({ ok: true, instancias: [instance] });
});


function reasonsOf(fixed: unknown): Record<string, string[]> {
  try {
    validateRecipeFixedParams("wordpress-conteudo", fixed);
  } catch (err) {
    expect(err, "validarFixosDaReceita não lançou").toBeInstanceOf(InvalidFixedParamsError);
    return (err as InvalidFixedParamsError).fieldErrors;
  }
  throw new Error("validarFixosDaReceita devia ter lançado (o Zod recusou)");
}

describe("validarFixosDaReceita — reasons include full paths", () => {
  it("invalid category slugs use categorias.0.taxonomia", () => {
    const reasons = reasonsOf({
      ...FIXED_OK,
      categorias: [
        {
          chave: "bairro",
          rotulo: "Neighborhood",
          taxonomia: "Localizacao",
          nivel: "filho",
          filtro: "contem",
        },
      ],
    });

    expect(Object.keys(reasons)).toContain("categorias.0.taxonomia");
    expect(reasons["categorias.0.taxonomia"]?.[0]).toContain("category name");

    expect(reasons["taxonomia"]).toBeUndefined();
  });

  it("hidden fields use esconder.meta_key and esconder.valores", () => {
    const field = reasonsOf({
      ...FIXED_OK,
      esconder: { meta_key: "situação do imóvel", valores: ["vendido"] },
    });
    expect(Object.keys(field)).toContain("esconder.meta_key");
    expect(field["esconder.meta_key"]?.[0]).toContain("field name");

    const hide = reasonsOf({
      ...FIXED_OK,
      esconder: { meta_key: "status_imovel", valores: [] },
    });
    expect(Object.keys(hide)).toContain("esconder.valores");
    expect(hide["esconder.valores"]?.[0]).toContain("Write at least one value to hide.");
  });

  it("duplicate keys identify campos.0.chave and row", () => {
    const reasonsLocal = reasonsOf({
      ...FIXED_OK,
      campos: [
        ...FIXED_OK.campos,
        { chave: "preco", rotulo: "Other", meta_key: "preco2", tipo: "texto", filtro: "nenhum" },
      ],
    });

    expect(Object.keys(reasonsLocal)).toContain("campos.1.chave");
    expect(reasonsLocal["campos.1.chave"]?.[0]).toContain("Each piece of data has only one key.");
  });

  it("reserved keys use campos.0.chave", () => {
    const reasonsLocal2 = reasonsOf({
      ...FIXED_OK,
      campos: [
        { chave: "id", rotulo: "Identifier", meta_key: "identificador", tipo: "texto", filtro: "nenhum" },
      ],
    });

    expect(Object.keys(reasonsLocal2)).toContain("campos.0.chave");
    expect(reasonsLocal2["campos.0.chave"]?.[0]).toContain("This key is reserved:");
  });

  it("incompatible filters use campos.0.filtro", () => {
    const reasonsLocal3 = reasonsOf({
      ...FIXED_OK,
      campos: [
        { chave: "ano", rotulo: "Ano", meta_key: "ano", tipo: "numero", filtro: "contem" },
      ],
    });

    expect(Object.keys(reasonsLocal3)).toContain("campos.0.filtro");
    expect(reasonsLocal3["campos.0.filtro"]?.[0]).toContain("The content filter only applies to a text field.");
  });

  it("missing fields use campos; empty post types use post_type", () => {
    const withoutFields = reasonsOf({ ...FIXED_OK, campos: [] });
    expect(Object.keys(withoutFields)).toContain("campos");
    expect(withoutFields["campos"]?.[0]).toContain("Map at least one site field.");

    const withoutType = reasonsOf({ ...FIXED_OK, post_type: "" });
    expect(Object.keys(withoutType)).toContain("post_type");
  });

  it("raw errors include paths for logging", () => {
    try {
      validateRecipeFixedParams("wordpress-conteudo", {
        ...FIXED_OK,
        esconder: { meta_key: "situação do imóvel", valores: ["vendido"] },
      });
      throw new Error("devia ter lançado");
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidFixedParamsError);
      expect((err as Error).message).toContain("fixos_invalidos:wordpress-conteudo");
      expect((err as Error).message).toContain("esconder.meta_key");
    }
  });
});
