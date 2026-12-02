import { describe, expect, it } from "vitest";

import { RECEITA_WOOCOMMERCE_PRODUTOS, TETO_ITENS_WOOCOMMERCE } from "./woocommerce";
import { validarConsultaDeReceita } from "./validador";

describe("woocommerce-produtos recipe", () => {
  it("builds SQL with ? placeholders, never concatenated values", () => {
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { termos: ["camisa"], preco_max: 200, so_em_estoque: true, limite: 3 },
      3,
    );

    expect(sql).not.toContain("camisa");
    expect(sql).not.toContain("200");
    expect(sql).not.toContain("instock");

    expect(sql).toContain("`wp_posts`");
    expect(values).toContain("product");
    expect(values).toContain("publish");
    expect(values).toContain("%camisa%");
    expect(values).toContain("camisa");
    expect(values).toContain(200);
    expect(values).toContain("instock");
    expect(values).toContain(3);
    expect(sql.split("?").length - 1).toBe(values.length);
  });

  it("two terms produce two union all blocks", () => {
    const { sql, valores: valuesLocal } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { termos: ["camisetas", "sorvetes"], limite: 3 },
      3,
    );
    expect(sql).toContain("union all");
    expect(sql.split("union all").length - 1).toBe(1);

    expect(valuesLocal).toContain("camisetas");
    expect(valuesLocal).toContain("sorvetes");
    expect(valuesLocal).toContain("%camiseta%");
    expect(valuesLocal).toContain("%sorvete%");
    expect(sql).not.toContain("%camisetasesorvetes%");
  });

  it("two-word terms require both words within one AND block", () => {
    const { sql, valores: valuesLocal2 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { termos: ["camiseta preta"], limite: 3 },
      3,
    );

    expect(sql.split(" and ").filter((c) => c.includes("like")).length).toBeGreaterThan(0);
    expect(valuesLocal2).toContain("%camiseta%");
    expect(valuesLocal2).toContain("%preta%");
  });

  it("includes post_excerpt in comparisons", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { termos: ["cueca"], limite: 3 },
      3,
    );
    expect(sql).toContain("post_excerpt");
  });

  it("validation rejects empty terms", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({ termos: [] }),
    ).toThrow();
  });

  it("validation rejects 5 terms; maximum is 4", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({
        termos: ["a", "b", "c", "d", "e"],
      }),
    ).toThrow();
  });

  it("validation rejects terms longer than 60 characters", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({
        termos: ["a".repeat(61)],
      }),
    ).toThrow();
  });

  it("malicious terms appear only in parameters, never SQL", () => {
    const { sql, valores: valuesLocal3 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { termos: ["x' or 1=1 --"], limite: 3 },
      3,
    );
    expect(sql).not.toContain("x' or 1=1 --");
    expect(sql).not.toContain("--");
    expect(valuesLocal3).toContain("x' or 1=1 --");
  });

  it("valid prefixes are backtick-quoted", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar({ prefixo: "loja_" }, {}, 5);
    expect(sql).toContain("`loja_posts`");
    expect(sql).toContain("`loja_postmeta`");
  });

  it("Zod rejects invalid prefixes", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosFixos.parse({ prefixo: "wp; drop table" }),
    ).toThrow();
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosFixos.parse({ prefixo: "a".repeat(21) }),
    ).toThrow();
  });

  it("Zod rejects negative prices", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({ preco_max: -1 }),
    ).toThrow();
  });

  it("Zod rejects limits above cap", () => {
    expect(() =>
      RECEITA_WOOCOMMERCE_PRODUTOS.parametrosDaBusca.parse({ limite: TETO_ITENS_WOOCOMMERCE + 1 }),
    ).toThrow();
  });

  it("built SQL passes validation with allowed tables", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar({ prefixo: "wp_" }, {}, 5);
    const tables = RECEITA_WOOCOMMERCE_PRODUTOS.tabelas({ prefixo: "wp_" });
    expect(() => validarConsultaDeReceita(sql, tables)).not.toThrow();
  });

  it("multiple-term union all passes validation with SELECT-only blocks", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { termos: ["camisetas", "sorvetes"], limite: 3 },
      3,
    );
    const tablesLocal = RECEITA_WOOCOMMERCE_PRODUTOS.tabelas({ prefixo: "wp_" });
    expect(() => validarConsultaDeReceita(sql, tablesLocal)).not.toThrow();
    expect(sql).toContain("union all");
  });

  it("absent terms retain one block", () => {
    const { sql, valores: valuesLocal4 } = RECEITA_WOOCOMMERCE_PRODUTOS.montar({ prefixo: "wp_" }, {}, 5);
    expect(sql).toMatch(/^select /i);
    expect(sql).not.toContain("union all");
    expect(valuesLocal4).toContain("product");
    expect(valuesLocal4).toContain("publish");
  });

  it("recentes ordering retains desc without terms", () => {
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: "wp_" },
      { ordem: "recentes" },
      5,
    );
    expect(sql).toContain("order by `wp_posts`.ID desc ");
  });

  it("description cites terms and [\"camiseta\", \"sorvete\"] examples", () => {
    expect(RECEITA_WOOCOMMERCE_PRODUTOS.descricao).toContain("termos");
    expect(RECEITA_WOOCOMMERCE_PRODUTOS.descricao).toContain('["t-shirt", "ice cream"]).');
  });
});
