import { describe, expect, it } from "vitest";

import { RECEITA_TABELA_DIRETA } from "./tabela-direta";
import { validarConsultaDeReceita } from "./validador";

const FIXED_CCT = {
  tabela: "wp_jet_cct_imovel",
  coluna_id: "_ID",
  coluna_titulo: "titulo",
  campos: [
    { chave: "preco", rotulo: "Selling price", coluna: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "quartos", rotulo: "Bedrooms", coluna: "quartos", tipo: "numero", filtro: "minimo" },
    { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "contem" },
  ],
  so_mostrar_quando: { coluna: "cct_status", valor: "publish" },
  esconder_quando: { coluna: "situacao", valores: ["vendido", "alugado"] },
};

describe("direct-table recipe unit coverage without MySQL", () => {
  it("builds mapped id, title and fields using ? placeholders", () => {
    const { sql, valores: values } = RECEITA_TABELA_DIRETA.montar(FIXED_CCT, {}, 5);
    expect(sql).toContain("select `_ID` as id, `titulo` as titulo");
    expect(sql).toContain("from `wp_jet_cct_imovel` t");
    expect(sql).toContain("where");
    expect(sql).toContain("order by `_ID`");
    expect(sql).toContain("limit ?");

    expect(sql.split("?").length - 1).toBe(values.length);
    expect(values).toContain("publish");
    expect(values).toContain("vendido");
    expect(values).toContain("alugado");
  });

  it("quotes output aliases to tolerate reserved keys", () => {
    const fixedWithReserved = {
      ...FIXED_CCT,
      campos: [
        { chave: "key", rotulo: "Key", coluna: "codigo", tipo: "texto", filtro: "nenhum" },
      ],
      so_mostrar_quando: undefined,
      esconder_quando: undefined,
    };
    const { sql } = RECEITA_TABELA_DIRETA.montar(fixedWithReserved, {}, 5);
    expect(sql).toContain("as `key`");
    expect(sql).not.toMatch(/as key\b/);
    expect(() =>
      validarConsultaDeReceita(sql, RECEITA_TABELA_DIRETA.tabelas(fixedWithReserved)),
    ).not.toThrow();
  });

  it("unknown filters throw ErroDeFiltroDesconhecido", () => {
    expect(() =>
      RECEITA_TABELA_DIRETA.montar(FIXED_CCT, { filtros: { inexistente: "x" } }, 5),
    ).toThrow(/não existe nesta receita/);
  });

  it("numeric filters with text throw ErroDeFiltroDesconhecido", () => {
    expect(() =>
      RECEITA_TABELA_DIRETA.montar(
        FIXED_CCT,
        { filtros: { quartos: "dois" } },
        5,
      ),
    ).toThrow(/espera um número/);
  });

  it("text filters with numbers throw ErroDeFiltroDesconhecido", () => {
    expect(() =>
      RECEITA_TABELA_DIRETA.montar(
        FIXED_CCT,
        { filtros: { bairro: 123 } },
        5,
      ),
    ).toThrow(/espera um texto/);
  });

  it("passes validation with allowed table", () => {
    const { sql } = RECEITA_TABELA_DIRETA.montar(FIXED_CCT, {}, 5);
    const tables = RECEITA_TABELA_DIRETA.tabelas(FIXED_CCT);
    expect(tables).toEqual(["wp_jet_cct_imovel"]);
    expect(() => validarConsultaDeReceita(sql, tables)).not.toThrow();
  });

  it("rejects unallowed tables to prevent security holes", () => {
    const { sql } = RECEITA_TABELA_DIRETA.montar(FIXED_CCT, {}, 5);
    expect(() => validarConsultaDeReceita(sql, ["outra_tabela"])).toThrow(
      /tabela_nao_liberada:wp_jet_cct_imovel/,
    );
  });

  it("colunas() includes mapped table columns for source guards", () => {
    const columns = RECEITA_TABELA_DIRETA.colunas(FIXED_CCT);
    expect(columns["wp_jet_cct_imovel"]).toContain("_ID");
    expect(columns["wp_jet_cct_imovel"]).toContain("titulo");
    expect(columns["wp_jet_cct_imovel"]).toContain("preco");
    expect(columns["wp_jet_cct_imovel"]).toContain("quartos");
    expect(columns["wp_jet_cct_imovel"]).toContain("bairro");
  });

  it("descreverFiltros lists configured filters", () => {
    expect(RECEITA_TABELA_DIRETA.descreverFiltros).toBeDefined();
    const description = RECEITA_TABELA_DIRETA.descreverFiltros!(FIXED_CCT);
    expect(description).toContain("preco (Preço de venda, maximo)");
    expect(description).toContain("quartos (Quartos, minimo)");
    expect(description).toContain("bairro (Bairro, contem)");
  });

  it("item cap is 5", () => {
    expect(RECEITA_TABELA_DIRETA.tetoDeItens).toBe(5);
    const { sql } = RECEITA_TABELA_DIRETA.montar(FIXED_CCT, {}, 5);
    expect(sql).toContain("limit ?");
  });

  it("colunas() includes show-only and hide-condition columns", () => {
    const columnsLocal = RECEITA_TABELA_DIRETA.colunas(FIXED_CCT);
    expect(columnsLocal["wp_jet_cct_imovel"]).toContain("cct_status");
    expect(columnsLocal["wp_jet_cct_imovel"]).toContain("situacao");
  });

  it("no show/hide conditions or filters means no WHERE", () => {
    const fixedWithoutRules = {
      tabela: "wp_jet_cct_imovel",
      coluna_id: "_ID",
      coluna_titulo: "titulo",
      campos: [
        { chave: "preco", rotulo: "Price", coluna: "preco", tipo: "preco", filtro: "maximo" },
      ],
    };
    const { sql } = RECEITA_TABELA_DIRETA.montar(fixedWithoutRules, {}, 5);
    expect(sql).not.toMatch(/\bwhere\b/i);
    expect(sql).toContain("from `wp_jet_cct_imovel` t order by `_ID` limit ?");
  });

  it("equality filter for text fields", () => {
    const fixedWithEqual = {
      ...FIXED_CCT,
      campos: [
        { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "igual" },
      ],
      so_mostrar_quando: undefined,
      esconder_quando: undefined,
    };
    const { sql, valores: valuesLocal } = RECEITA_TABELA_DIRETA.montar(
      fixedWithEqual,
      { filtros: { bairro: "Centro" } },
      5,
    );
    expect(sql).toContain("`bairro` = ?");
    expect(valuesLocal).toContain("Centro");
    expect(sql).not.toContain("%");
  });

  it("LIKE escapes agent-provided % and _ wildcards", () => {
    const fixedWithContains = {
      ...FIXED_CCT,
      campos: [
        { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "contem" },
      ],
      so_mostrar_quando: undefined,
      esconder_quando: undefined,
    };
    const { sql, valores: valuesLocal2 } = RECEITA_TABELA_DIRETA.montar(
      fixedWithContains,
      { filtros: { bairro: "100% _centro_" } },
      5,
    );

    expect(sql).toContain("like ? escape '!'");
    expect(valuesLocal2[0]).toBe("%100!% !_centro!_%");

    expect(sql).not.toContain("100%");
    expect(sql).not.toContain("_centro_");
  });
});
