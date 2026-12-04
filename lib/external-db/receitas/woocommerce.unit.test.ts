import { describe, expect, it } from "vitest";

import { RECEITA_WOOCOMMERCE_PRODUTOS } from "./woocommerce";
import { validarConsultaDeReceita } from "./validador";

describe("woocommerce-produtos recipe unit coverage without MySQL", () => {
  const fixed = { prefixo: "wp_" };

  it("post_status = publish excludes drafts", () => {
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(fixed, {}, 5);
    expect(sql).toContain("post_status = ?");
    expect(values).toContain("publish");
    expect(sql).toContain("post_type = ?");
    expect(values).toContain("product");
    const tables = RECEITA_WOOCOMMERCE_PRODUTOS.tabelas({ prefixo: "wp_" });
    expect(() => validarConsultaDeReceita(sql, tables)).not.toThrow();
  });

  it("preco_max compares using DECIMAL(10,2) casts", () => {
    const { sql, valores: valuesLocal } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      fixed,
      { preco_max: 60 },
      5,
    );
    expect(sql).toContain("CAST");
    expect(sql).toContain("DECIMAL(10,2)");
    expect(valuesLocal).toContain(60);
  });

  it("raw values never concatenate into SQL; always ?", () => {
    const { sql, valores: valuesLocal2 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      fixed,
      { termos: ["camisa"], preco_max: 60, so_em_estoque: true, limite: 3 },
      3,
    );

    expect(sql).not.toContain("camisa");
    expect(sql).not.toContain("60");
    expect(sql).not.toContain("instock");
    expect(sql).not.toContain("publish");
    expect(sql).not.toContain("product");
    expect(sql.split("?").length - 1).toBe(valuesLocal2.length);
    expect(valuesLocal2).toEqual([
      "camisa",
      "_price",
      "_regular_price",
      "_sku",
      "_stock_status",
      "product",
      "publish",
      60,
      "instock",
      "%camisa%",
      "%camisa%",
      "%camisa%",
      3,
      3, // limite total externo
    ]);
  });

  it("placeholders align with values in textual order (R-A)", () => {
    const { sql, valores: valuesLocal3 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      fixed,
      { termos: ["camisa"], preco_max: 60, so_em_estoque: true, limite: 3 },
      3,
    );


    const parts = sql.split("?");
    if (parts.length - 1 !== valuesLocal3.length) {
      throw new Error(`esperava ${valuesLocal3.length} placeholders, achou ${parts.length - 1}`);
    }
    let rendered = "";
    for (let i = 0; i < parts.length; i++) {
      rendered += parts[i];
      if (i < valuesLocal3.length) {
        const v = valuesLocal3[i];
        rendered += typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : String(v);
      }
    }


    expect(sql.split("?").length - 1).toBe(valuesLocal3.length);


    expect(rendered).toContain("meta_key = '_price'");
    expect(rendered).toContain("meta_key = '_regular_price'");
    expect(rendered).toContain("meta_key = '_sku'");
    expect(rendered).toContain("meta_key = '_stock_status'");


    expect(rendered).toContain("post_type = 'product'");
    expect(rendered).toContain("post_status = 'publish'");
    expect(rendered).toContain("limit 3");
  });

  it("Zod rejects invalid prefixes", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosFixos.parse({ prefixo: "wp; drop table" }),
    ).toThrow();
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosFixos.parse({ prefixo: "a".repeat(21) }),
    ).toThrow();
  });

  it("default ordering ends with order by ID and limit without desc", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(fixed, {}, 5);
    expect(sql).toContain("order by `wp_posts`.ID ");
    expect(sql).toContain(" limit ");
    expect(sql).not.toContain("desc");
  });

  it("recentes adds desc to order by", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(fixed, { ordem: "recentes" }, 5);
    expect(sql).toContain("order by `wp_posts`.ID desc ");
    expect(sql).toContain(" limit ");
  });

  it("Zod rejects invalid ordering", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({ ordem: "qualquer" }),
    ).toThrow();
  });

  it("description explains recentes ordering", () => {
    expect(RECEITA_WOOCOMMERCE_PRODUTOS.descricao).toContain("ordem: \"recentes\"");
  });

  it("['camisetas', 'sorvetes'] creates two union all blocks", () => {
    const { sql, valores: valuesLocal4 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      fixed,
      { termos: ["camisetas", "sorvetes"], limite: 3 },
      3,
    );
    expect(sql).toContain("union all");
    expect(sql.split("union all").length - 1).toBe(1);

    expect(valuesLocal4).toContain("%camiseta%");
    expect(valuesLocal4).toContain("%sorvete%");
    expect(sql).not.toContain("%camisetasesorvetes%");
  });

  it("two-word terms require both words in the same AND block", () => {
    const { sql, valores: valuesLocal5 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      fixed,
      { termos: ["camiseta preta"], limite: 3 },
      3,
    );
    expect(valuesLocal5).toContain("%camiseta%");
    expect(valuesLocal5).toContain("%preta%");

    expect(sql).toContain("post_title");
    expect(sql).toContain("post_excerpt");
  });

  it("includes post_excerpt in comparisons", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(fixed, { termos: ["cueca"], limite: 3 }, 3);
    expect(sql).toContain("post_excerpt");
  });

  it("validation rejects empty term arrays", () => {
    expect(() => RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({ termos: [] })).toThrow();
  });

  it("validation rejects 5 terms; maximum is 4", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({ termos: ["a", "b", "c", "d", "e"] }),
    ).toThrow();
  });

  it("malicious terms appear only in values, never SQL", () => {
    const { sql, valores: valuesLocal6 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      fixed,
      { termos: ["x' or 1=1 --"], limite: 3 },
      3,
    );
    expect(sql).not.toContain("x' or 1=1 --");
    expect(sql).not.toContain("--");
    expect(valuesLocal6).toContain("x' or 1=1 --");
  });

  it("absent terms retain a single block", () => {
    const { sql, valores: valuesLocal7 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(fixed, {}, 5);
    expect(sql).toMatch(/^select /i);
    expect(sql).not.toContain("union all");
    expect(valuesLocal7).toContain("product");
    expect(valuesLocal7).toContain("publish");
  });

  it("recentes ordering retains desc without terms", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(fixed, { ordem: "recentes" }, 5);
    expect(sql).toContain("order by `wp_posts`.ID desc ");
  });

  it("description cites terms and [\"camiseta\", \"sorvete\"] examples", () => {
    expect(RECEITA_WOOCOMMERCE_PRODUTOS.descricao).toContain("termos");
    expect(RECEITA_WOOCOMMERCE_PRODUTOS.descricao).toContain('["t-shirt", "ice cream"]).');
  });
});
