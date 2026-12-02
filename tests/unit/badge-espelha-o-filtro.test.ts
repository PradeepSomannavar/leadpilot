import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  contagemSoNaoLidas,
  filtrosAuxiliaresDaContagem,
} from "@/app/api/v1/conversations/counts/route";
import { aplicarMarcador, predicadoDoMarcador } from "@/lib/inbox/marcador-da-conversa";

const sp = (s: string) => new URLSearchParams(s);

const COUNT = "app/api/v1/conversations/counts/route.ts";
const LIST = "app/api/v1/conversations/_handler.ts";
const RULE = "lib/inbox/marcador-da-conversa.ts";


const PREDICATE_HAND = /tags\.cs\.|tags_do_contato\.cs\./;


const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

type QueryFalse = { or: (filter: string) => QueryFalse };


function queryThatRecords(): { consulta: QueryFalse; ors: string[] } {
  const ors: string[] = [];
  const query: QueryFalse = {
    or: (filter) => {
      ors.push(filter);
      return query;
    },
  };
  return { consulta: query, ors };
}

describe("what filters does the count apply", () => {
  it("the channel becomes equality — it is a real column", () => {
    expect(filtrosAuxiliaresDaContagem(sp("channel_session_id=abc"))).toContainEqual([
      "channel_session_id",
      "abc",
    ]);
  });

  it("the marker does NOT become equality in a column that does not exist (#1223)", () => {
    expect(filtrosAuxiliaresDaContagem(sp("tag=urgente"))).toEqual([]);
  });

  it("unread is read separately, because it is not equality but `> 0`", () => {
    expect(contagemSoNaoLidas(sp("unread=true"))).toBe(true);
    expect(contagemSoNaoLidas(sp(""))).toBe(false);
  });

  it("CONTROL: no URL filter, no extra predicates", () => {


    expect(filtrosAuxiliaresDaContagem(sp(""))).toEqual([]);
    expect(filtrosAuxiliaresDaContagem(sp("tag="))).toEqual([]);
  });

  it("the search does NOT enter, and this is a declared decision", () => {
    expect(filtrosAuxiliaresDaContagem(sp("search=paulo"))).toEqual([]);
  });
});

describe("the count marker is the one on the list — just one ruler", () => {
  it("the ruler matches the TWO boxes where you mark", () => {
    expect(predicadoDoMarcador("urgente")).toBe(
      'tags.cs."{\\"urgente\\"}",tags_do_contato.cs."{\\"urgente\\"}"',
    );
  });

  it("marker with `,` and `}` arrives in one piece — `or=` does not become another tree", () => {
    expect(predicadoDoMarcador("vip,ouro}")).toBe(
      'tags.cs."{\\"vip,ouro}\\"}",tags_do_contato.cs."{\\"vip,ouro}\\"}"',
    );
  });

  it("the ruler applies `or=` and returns the SAME query", () => {
    const { consulta: query, ors } = queryThatRecords();
    expect(aplicarMarcador(query, "urgente")).toBe(query);
    expect(ors).toEqual([predicadoDoMarcador("urgente")]);
  });

  it("no marker, no `or=` — and the query comes back intact", () => {
    const { consulta: query, ors } = queryThatRecords();
    expect(aplicarMarcador(query, "")).toBe(query);
    expect(aplicarMarcador(query, null)).toBe(query);
    expect(ors).toEqual([]);
  });

  it.each([COUNT, LIST])("%s consumes the ruler", (path) => {
    const src = readFileSync(path, "utf8");
    expect(src).toContain("aplicarMarcadores(");
    expect(
      src,
      "a rota voltou ao caminho singular — o filtro de VÁRIAS etiquetas (E/OU) seria ignorado",
    ).not.toMatch(/aplicarMarcador\((?!s)/);
  });

  it.each([COUNT, LIST])("%s does not write the predicate by hand", (path) => {
    expect(
      withoutComments(readFileSync(path, "utf8")),
      `${path}: predicado de marcador escrito fora da régua — a segunda régua sempre diverge`,
    ).not.toMatch(PREDICATE_HAND);
  });

  it("CONTROL: the fence sees the predicate it prohibits", () => {


    expect(withoutComments('q = q.or("tags.cs.{a},tags_do_contato.cs.{a}");')).toMatch(
      PREDICATE_HAND,
    );
    expect(
      withoutComments(readFileSync(RULE, "utf8")),
      "a régua é o único lugar onde o predicado pode aparecer",
    ).toMatch(PREDICATE_HAND);
  });
});

describe("no counts are assembled outside the factory", () => {
  const source = readFileSync("app/api/v1/conversations/counts/route.ts", "utf8");

  it("all counting comes from `countExact()`", () => {
    const insideOfPromiseAll = source.slice(
      source.indexOf("await Promise.all(["),
      source.indexOf("]);", source.indexOf("await Promise.all([")),
    );
    expect(insideOfPromiseAll).not.toBe("");
    const rowsOfCount = insideOfPromiseAll
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("supabase") || l.includes('.from("conversations")'));
    expect(
      rowsOfCount,
      "contagem montada direto no supabase, por fora de countExact() — ela não herda nem a organização nem os filtros",
    ).toEqual([]);
  });

  it("the factory applies the auxiliaries And the unread", () => {
    const factory = source.slice(
      source.indexOf("const countExact = ("),
      source.indexOf("await Promise.all(["),
    );
    expect(factory).toContain("organization_id");
    expect(factory, "os filtros auxiliares não entram na fábrica").toContain("auxiliares");
    expect(factory, "o filtro de não lidas não entra na fábrica").toContain("soNaoLidas");
  });

  it("Factory Apply Marker Ruler (#1223)", () => {
    const factory = source.slice(
      source.indexOf("const countExact = ("),
      source.indexOf("await Promise.all(["),
    );
    expect(factory, "o marcador não entra na fábrica").toContain("aplicarMarcadores(");
  });

  it("the Closed tab HAS a count — the competitor shows 8067 and we showed nothing", () => {
    expect(source).toContain("closed: closed.count");
  });

  it("the comment does not mention a test file that does not exist", () => {
    expect(source).not.toContain("badge-espelha-a-aba");
  });
});
