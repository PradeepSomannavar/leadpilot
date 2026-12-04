import { describe, expect, it } from "vitest";

import {
  filtroDaBuscaDoCatalogo,
  intervaloDaPagina,
  paginaDaUrl,
  paginaPedida,
  queryDaTela,
  ultimaPagina,
} from "@/lib/catalogo/busca-da-tela";


const conditions = (f: string | null) => (f ?? "").split(",");

describe("filterDaBuscaDoCatalogo — the term entered, before becoming a filter", () => {
  it("search in the four columns that the screen shows", () => {
    expect(conditions(filtroDaBuscaDoCatalogo("g17"))).toEqual([
      "nome.ilike.*g17*",
      "codigo.ilike.*g17*",
      "marca.ilike.*g17*",
      "categoria.ilike.*g17*",
    ]);
  });

  it("space becomes wildcard: 'glock 17' thinks 'Glock G17'", () => {
    expect(conditions(filtroDaBuscaDoCatalogo("glock 17"))[0]).toBe("nome.ilike.*glock*17*");
  });

  it("comma does not inject condition", () => {
    expect(conditions(filtroDaBuscaDoCatalogo("pistola,ativo.eq.false"))).toHaveLength(4);
  });

  it("unpaired parenthesis does not drop the filter", () => {
    const f = filtroDaBuscaDoCatalogo("(15) 99259");
    expect(f).not.toMatch(/[()]/);
    expect(conditions(f)[0]).toBe("nome.ilike.*15*99259*");
  });

  it("the backslash (the LIKE escape) is also literal", () => {

    expect(conditions(filtroDaBuscaDoCatalogo("abc\\"))[0]).toBe("nome.ilike.*abc\\\\*");
    expect(conditions(filtroDaBuscaDoCatalogo("a\\b"))[0]).toBe("nome.ilike.*a\\\\b*");
  });

  it("`%` and `_` typed are literals, not wildcards", () => {
    expect(conditions(filtroDaBuscaDoCatalogo("50%_off"))[0]).toBe("nome.ilike.*50\\%\\_off*");
  });

  it.each(["", "   ", "a", ", ,", "()", "**"])(
    "term that is not worth a query (%j) does not filter — and never becomes `%%`",
    (term) => {
      expect(filtroDaBuscaDoCatalogo(term)).toBeNull();
    },
  );
});

describe("pagination by URL", () => {
  it.each([
    [undefined, 1],
    ["", 1],
    ["0", 1],
    ["-3", 1],
    ["abc", 1],
    ["3", 3],
  ])("page=%j becomes %d", (bruto, expected) => {
    expect(paginaDaUrl(bruto)).toBe(expected);
  });

  it.each([
    [undefined, null],
    ["", null],
    ["0", null],
    ["-3", null],
    ["abc", null],
    ["2x", null],
    ["1.5", null],
    ["3", 3],
    [" 7 ", 7],
  ])("pageRequest(%j) → %j (invalid counts as absent)", (bruto, expected) => {
    expect(paginaPedida(bruto)).toBe(expected);
  });

  it("page N is the slice [(N-1)*50, N*50-1]", () => {
    expect(intervaloDaPagina(1)).toEqual([0, 49]);
    expect(intervaloDaPagina(3)).toEqual([100, 149]);
  });
});

describe("return to a page that exists", () => {
  it.each([
    [0, 1],
    [1, 1],
    [50, 1],
    [51, 2],
    [529, 11],
  ])("%d products → last page %d", (total, expected) => {
    expect(ultimaPagina(total)).toBe(expected);
  });

  it("the screen query omits empty search and page 1", () => {
    expect(queryDaTela("", 1)).toBe("");
    expect(queryDaTela("  g17 ", 1)).toBe("?busca=g17");
    expect(queryDaTela("g17", 3)).toBe("?busca=g17&pagina=3");
    expect(queryDaTela("", 2)).toBe("?pagina=2");
  });
});
