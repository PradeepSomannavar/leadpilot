import { describe, expect, it } from "vitest";

import { InvalidReadError, MYSQL_SYNTAX, POSTGRES_SYNTAX, buildQueryWith } from "./montagem";
import type { ReadRequest } from "./types";

const ALLOWED = new Set(["id", "nome", "total", "status"]);

function request(extra: Partial<ReadRequest> = {}): ReadRequest {
  return { schema: "loja", tabela: "pedidos", colunas: [], filtros: [], limite: 50, offset: 0, ...extra };
}

describe("montarConsultaCom — PostgreSQL output remains unchanged", () => {
  it("double-quotes identifiers and numbers $n parameters", () => {
    const c = buildQueryWith(
      POSTGRES_SYNTAX,
      request({ colunas: ["id", "total"], filtros: [{ coluna: "status", operador: "eq", valor: "pago" }], ordem: { coluna: "id", desc: true } }),
      ALLOWED,
    );
    expect(c.text).toBe(
      'select "id", "total" from "loja"."pedidos" where "status" = $1 order by "id" desc limit 50 offset 0',
    );
    expect(c.values).toEqual(["pago"]);
  });

  it("contem ignores case/whitespace and escapes backslashes", () => {
    const c = buildQueryWith(POSTGRES_SYNTAX, request({ filtros: [{ coluna: "nome", operador: "contem", valor: "CB 250_%" }] }), ALLOWED);
    expect(c.text).toContain(`replace(lower(cast("nome" as text)), ' ', '') like $1 escape '\\'`);
    expect(c.values).toEqual(["%cb250\\_\\%%"]);
  });
});

describe("montarConsultaCom — MySQL", () => {
  it("backtick-quotes identifiers and uses ? parameters", () => {
    const c = buildQueryWith(
      MYSQL_SYNTAX,
      request({
        colunas: ["id", "total"],
        filtros: [
          { coluna: "status", operador: "eq", valor: "pago" },
          { coluna: "total", operador: "gte", valor: 10 },
        ],
        ordem: { coluna: "id" },
      }),
      ALLOWED,
    );
    expect(c.text).toBe(
      "select `id`, `total` from `loja`.`pedidos` where `status` = ? and `total` >= ? order by `id` asc limit 50 offset 0",
    );
    expect(c.values).toEqual(["pago", 10]);
  });

  it("contem/comeca_com cast as char and escape ! itself", () => {
    const contains = buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "nome", operador: "contem", valor: "CB 250_%!" }] }), ALLOWED);
    expect(contains.text).toContain("replace(lower(cast(`nome` as char)), ' ', '') like ? escape '!'");
    expect(contains.values).toEqual(["%cb250!_!%!!%"]);
    const starts = buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "nome", operador: "comeca_com", valor: "Ab" }] }), ALLOWED);
    expect(starts.values).toEqual(["ab%"]);
  });

  it("doubles embedded backticks so identifiers cannot close quoting", () => {
    const c = buildQueryWith(MYSQL_SYNTAX, request({ schema: "a`b", tabela: "t`" }), ALLOWED);
    expect(c.text).toContain("from `a``b`.`t```");
  });

  it("in arrays use placeholders; empty becomes false; nonarrays reject", () => {
    const c = buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "status", operador: "in", valor: ["a", "b"] }] }), ALLOWED);
    expect(c.text).toContain("`status` in (?, ?)");
    expect(c.values).toEqual(["a", "b"]);
    expect(buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "status", operador: "in", valor: [] }] }), ALLOWED).text).toContain("where false");
    expect(() => buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "status", operador: "in", valor: "a" }] }), ALLOWED)).toThrow(InvalidReadError);
  });

  it("null eq/ne become is null/is not null without parameters", () => {
    const eq = buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "status", operador: "eq", valor: null }] }), ALLOWED);
    expect(eq.text).toContain("`status` is null");
    expect(eq.values).toEqual([]);
    const ne = buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "status", operador: "ne", valor: null }] }), ALLOWED);
    expect(ne.text).toContain("`status` is not null");
  });

  it("rejects unallowed projection, filter and sort columns", () => {
    expect(() => buildQueryWith(MYSQL_SYNTAX, request({ colunas: ["senha"] }), ALLOWED)).toThrow(/coluna_inexistente:senha/);
    expect(() => buildQueryWith(MYSQL_SYNTAX, request({ filtros: [{ coluna: "senha", operador: "eq", valor: 1 }] }), ALLOWED)).toThrow(/coluna_inexistente/);
    expect(() => buildQueryWith(MYSQL_SYNTAX, request({ ordem: { coluna: "senha" } }), ALLOWED)).toThrow(/coluna_inexistente/);
  });

  it("applies connection/absolute caps; numeric limit/offset never contain user text", () => {
    const c = buildQueryWith(MYSQL_SYNTAX, request({ limite: 5000, offset: 7 }), ALLOWED, { limiteMax: 100 });
    expect(c.limite).toBe(100);
    expect(c.text.endsWith("limit 100 offset 7")).toBe(true);
  });
});
