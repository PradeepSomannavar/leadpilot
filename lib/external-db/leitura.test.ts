import { describe, expect, it } from "vitest";

import { InvalidReadError, buildQuery, quoteIdentifier } from "./leitura";
import { ROW_LIMIT } from "./limites";
import type { ReadRequest } from "./types";

const COLS = new Set(["id", "nome", "criado_em", "valor"]);

function request(over: Partial<ReadRequest> = {}): ReadRequest {
  return {
    schema: "public",
    tabela: "pedidos",
    colunas: [],
    filtros: [],
    limite: 50,
    offset: 0,
    ...over,
  };
}

describe("quotarIdentificador", () => {
  it("escapes double quotes", () => {
    expect(quoteIdentifier('a"b')).toBe('"a""b"');
  });
});

describe("montarConsulta", () => {
  it("builds SELECT with columns, filters, sorting and pagination", () => {
    const r = buildQuery(
      request({
        colunas: ["id", "nome"],
        filtros: [{ coluna: "id", operador: "eq", valor: 42 }],
        ordem: { coluna: "nome", desc: true },
        limite: 10,
        offset: 20,
      }),
      COLS,
    );
    expect(r.text).toBe(
      'select "id", "nome" from "public"."pedidos" where "id" = $1 order by "nome" desc limit 10 offset 20',
    );
    expect(r.values).toEqual([42]);
  });

  it("absent columns become *", () => {
    const r = buildQuery(request(), COLS);
    expect(r.text).toContain('select * from "public"."pedidos"');
  });

  it("rejects uncataloged columns to prevent identifier injection", () => {
    expect(() =>
      buildQuery(request({ colunas: ['nome"; drop table x; --'] }), COLS),
    ).toThrow(InvalidReadError);
    expect(() =>
      buildQuery(request({ filtros: [{ coluna: "senha", operador: "eq", valor: "x" }] }), COLS),
    ).toThrow(InvalidReadError);
  });

  it("quotes unusual table names; callers validate existence", () => {
    const r = buildQuery(request({ tabela: 'ped idos"; --' }), COLS);
    expect(r.text).toContain('from "public"."ped idos""; --"');
  });

  it("parameterizes values in column order", () => {
    const r = buildQuery(
      request({
        filtros: [
          { coluna: "nome", operador: "contem", valor: "ana" },
          { coluna: "valor", operador: "gte", valor: 100 },
        ],
      }),
      COLS,
    );
    expect(r.text).toContain(`"nome"`);
    expect(r.text).toContain(`"valor" >= $2`);
    expect(r.values).toEqual(["%ana%", 100]);
  });

  it("escapes LIKE wildcards for contem", () => {
    const r = buildQuery(
      request({ filtros: [{ coluna: "nome", operador: "contem", valor: "50%_a" }] }),
      COLS,
    );
    expect(r.values).toEqual(["%50\\%\\_a%"]);
    expect(r.text).toContain("escape '\\'");
  });

  it("empty in lists become false; populated lists become placeholders", () => {
    expect(buildQuery(request({ filtros: [{ coluna: "id", operador: "in", valor: [] }] }), COLS).text).toContain(
      "where false",
    );
    const r = buildQuery(
      request({ filtros: [{ coluna: "id", operador: "in", valor: [1, 2, 3] }] }),
      COLS,
    );
    expect(r.text).toContain('"id" in ($1, $2, $3)');
    expect(r.values).toEqual([1, 2, 3]);
  });

  it("in without an array is an error", () => {
    expect(() =>
      buildQuery(request({ filtros: [{ coluna: "id", operador: "in", valor: "1,2" }] }), COLS),
    ).toThrow(InvalidReadError);
  });

  it("nulo/nao_nulo consume no parameter", () => {
    const r = buildQuery(
      request({
        filtros: [
          { coluna: "nome", operador: "nulo" },
          { coluna: "valor", operador: "nao_nulo" },
        ],
      }),
      COLS,
    );
    expect(r.text).toContain('"nome" is null');
    expect(r.text).toContain('"valor" is not null');
    expect(r.values).toEqual([]);
  });

  it("eq with null becomes is null", () => {
    const r = buildQuery(request({ filtros: [{ coluna: "nome", operador: "eq", valor: null }] }), COLS);
    expect(r.text).toContain('"nome" is null');
  });

  it("enforces absolute limit and defaults invalid values", () => {
    expect(buildQuery(request({ limite: 999999 }), COLS).limite).toBe(ROW_LIMIT.maximo);
    expect(buildQuery(request({ limite: 0 }), COLS).limite).toBe(50);
    expect(buildQuery(request({ limite: Number.NaN }), COLS).limite).toBe(50);
    expect(buildQuery(request({ offset: -5 }), COLS).offset).toBe(0);
  });

  it("respects smaller connection caps", () => {
    const r = buildQuery(request({ limite: 400 }), COLS, { limiteMax: 120 });
    expect(r.limite).toBe(120);
    expect(r.text).toContain("limit 120");
  });

  it("invalid limiteMax uses absolute cap, never unlimited", () => {
    expect(buildQuery(request({ limite: 999999 }), COLS, { limiteMax: 0 }).limite).toBe(
      ROW_LIMIT.maximo,
    );
    expect(buildQuery(request({ limite: 999999 }), COLS, { limiteMax: Number.NaN }).limite).toBe(
      ROW_LIMIT.maximo,
    );
  });

  it("rejects unnamed tables", () => {
    expect(() => buildQuery(request({ tabela: "" }), COLS)).toThrow(InvalidReadError);
  });
});
