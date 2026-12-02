import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  aplicarAoCatalogo,
  colunasLiberadas,
  fontesSchema,
  lerFontesDoBanco,
  MAX_BYTES_DAS_FONTES,
  MAX_FONTES,
  tabelaLiberada,
  tamanhoComoJsonb,
  type Fonte,
  type RegraDeFontes,
} from "./fontes";
import type { TabelaExterna } from "./types";

const T = (schema: string, name: string, cols: string[], pk: string[] = ["id"]): TabelaExterna => ({
  schema,
  nome: name,
  tipo: "tabela",
  colunas: cols.map((c, i) => ({ nome: c, tipo: "text", nulavel: true, posicao: i + 1 })),
  chavePrimaria: pk,
  estimativaLinhas: 10,
});

const CATALOG: TabelaExterna[] = [
  T("public", "clientes", ["id", "nome", "cpf"]),
  T("public", "pedidos", ["id", "status"]),
  T("public", "wp_users", ["id", "user_pass"]),
  T("outro", "pedidos", ["id", "x"]),
];

const f = (schema: string, table: string, columns: string[] | null = null, description = ""): Fonte => ({
  schema,
  tabela: table,
  colunas: columns,
  descricao: description,
});

const list = (...sources: Fonte[]): RegraDeFontes => ({ modo: "list", fontes: sources });
const EVERYTHING: RegraDeFontes = { modo: "all", fontes: [] };

describe("fontesSchema", () => {
  it("accepts valid lists and trims whitespace", () => {
    const r = fontesSchema.parse([{ schema: " public ", tabela: "clientes", colunas: ["id"], descricao: " Quem compra " }]);
    expect(r[0]).toEqual({ schema: "public", tabela: "clientes", colunas: ["id"], descricao: "Quem compra" });
  });

  it("rejects duplicate tables", () => {
    expect(() => fontesSchema.parse([f("public", "clientes"), f("public", "clientes")])).toThrow();
  });

  it("accepts identical names across schemas", () => {
    expect(() => fontesSchema.parse([f("public", "pedidos"), f("outro", "pedidos")])).not.toThrow();
  });

  it("rejects empty column lists; null means all", () => {
    expect(() => fontesSchema.parse([f("public", "clientes", [])])).toThrow();
  });

  it("rejects descriptions over 300 characters, extra fields and over 200 sources", () => {
    expect(() => fontesSchema.parse([f("public", "a", null, "x".repeat(301))])).toThrow();
    expect(() => fontesSchema.parse([{ ...f("public", "a"), extra: 1 }])).toThrow();
    const remaining = Array.from({ length: MAX_FONTES + 1 }, (_, i) => f("public", `t${i}`));
    expect(() => fontesSchema.parse(remaining)).toThrow();
  });
});

describe("lerFontesDoBanco — fails CLOSED", () => {
  it("garbage JSONB returns ok:false, never an empty list opening access", () => {
    expect(lerFontesDoBanco("não é array")).toEqual({ ok: false });
    expect(lerFontesDoBanco([{ schema: "public" }])).toEqual({ ok: false });
    expect(lerFontesDoBanco(null)).toEqual({ ok: false });
  });

  it("valid lists pass", () => {
    expect(lerFontesDoBanco([f("public", "clientes")])).toEqual({ ok: true, fontes: [f("public", "clientes")] });
  });
});

describe("aplicarAoCatalogo", () => {
  it("all mode returns unchanged catalog for backward compatibility", () => {
    expect(aplicarAoCatalogo(EVERYTHING, CATALOG)).toEqual(CATALOG);
  });

  it("list mode returns allowed sources in LIST ORDER", () => {
    const r = aplicarAoCatalogo(list(f("public", "pedidos"), f("public", "clientes")), CATALOG);
    expect(r.map((t) => `${t.schema}.${t.nome}`)).toEqual(["public.pedidos", "public.clientes"]);
  });

  it("excludes unlisted wp_users", () => {
    const r = aplicarAoCatalogo(list(f("public", "clientes")), CATALOG);
    expect(r.some((t) => t.nome === "wp_users")).toBe(false);
  });

  it("same table across two schemas: only allowed one appears", () => {
    const r = aplicarAoCatalogo(list(f("outro", "pedidos")), CATALOG);
    expect(r.map((t) => `${t.schema}.${t.nome}`)).toEqual(["outro.pedidos"]);
  });

  it("column restrictions also hide restricted primary keys", () => {
    const r = aplicarAoCatalogo(list(f("public", "clientes", ["nome"])), CATALOG);
    expect(r[0]?.colunas.map((c) => c.nome)).toEqual(["nome"]);
    expect(r[0]?.chavePrimaria).toEqual([]);
  });

  it("administrator descriptions accompany tables; empty descriptions add no field", () => {
    const r = aplicarAoCatalogo(list(f("public", "clientes", null, "Quem compra de nós"), f("public", "pedidos")), CATALOG);
    expect(r[0]?.descricao).toBe("Quem compra de nós");
    expect(r[1]).not.toHaveProperty("descricao");
  });

  it("missing source tables are ignored without errors", () => {
    const r = aplicarAoCatalogo(list(f("public", "fantasma"), f("public", "clientes")), CATALOG);
    expect(r.map((t) => t.nome)).toEqual(["clientes"]);
  });

  it("empty list mode shows nothing", () => {
    expect(aplicarAoCatalogo(list(), CATALOG)).toEqual([]);
  });
});

describe("tabelaLiberada and colunasLiberadas", () => {
  it("all permits every table; list permits exact selected names", () => {
    expect(tabelaLiberada(EVERYTHING, "public", "qualquer")).toBe(true);
    expect(tabelaLiberada(list(f("public", "clientes")), "public", "clientes")).toBe(true);
    expect(tabelaLiberada(list(f("public", "clientes")), "public", "Clients")).toBe(false);
    expect(tabelaLiberada(list(f("public", "clientes")), "outro", "clientes")).toBe(false);
  });

  it("colunasLiberadas: missing returns null; all returns everything; restrictions intersect", () => {
    expect(colunasLiberadas(EVERYTHING, null)).toBeNull();
    expect(colunasLiberadas(EVERYTHING, CATALOG[0]!)).toEqual(new Set(["id", "nome", "cpf"]));
    expect(colunasLiberadas(list(f("public", "clientes", ["nome", "inexistente"])), CATALOG[0]!)).toEqual(new Set(["nome"]));
    expect(colunasLiberadas(list(f("public", "clientes")), CATALOG[0]!)).toEqual(new Set(["id", "nome", "cpf"]));
  });

  it("unlisted tables return null columns even when cataloged", () => {
    expect(colunasLiberadas(list(f("public", "clientes")), CATALOG[2]!)).toBeNull();
  });
});

describe("byte cap mirrors database CHECK", () => {
  const sourceFull = (i: number, columnsLocal: string[]): Fonte => ({
    schema: "s",
    tabela: `t${i}`,
    colunas: columnsLocal,
    descricao: "",
  });

  it("tamanhoComoJsonb includes spaces after colons and commas", () => {
    expect(tamanhoComoJsonb([{ schema: "a", tabela: "b", colunas: null, descricao: "" }])).toBe(66);
    expect(Buffer.byteLength(JSON.stringify([{ schema: "a", tabela: "b", colunas: null, descricao: "" }]), "utf8")).toBe(59);
  });

  it("accented characters count as 2 bytes", () => {
    expect(tamanhoComoJsonb(["é"])).toBe(6); // `[` + `"é"` (1 + 2 + 1) + `]`
  });

  it("accepts lists just below 256 KiB", () => {
    const below = Array.from({ length: 9 }, (_, i) => sourceFull(i, Array(200).fill("a".repeat(128))));
    expect(tamanhoComoJsonb(below)).toBeLessThanOrEqual(MAX_BYTES_DAS_FONTES);
    expect(() => fontesSchema.parse(below)).not.toThrow();
  });

  it("rejects lists just above 256 KiB with Portuguese message", () => {
    const above = Array.from({ length: 10 }, (_, i) => sourceFull(i, Array(200).fill("a".repeat(128))));
    expect(tamanhoComoJsonb(above)).toBeGreaterThan(MAX_BYTES_DAS_FONTES);
    const read = fontesSchema.safeParse(above);
    expect(read.success).toBe(false);
    if (!read.success) {
      expect(read.error.issues.map((i) => i.message).join(" ")).toContain("256 KiB");
    }
  });

  it("measures JSONB, not JSON.stringify", () => {
    const listLocal = Array.from({ length: 200 }, (_, i) => sourceFull(i, Array(200).fill("aaa")));
    const naive = Buffer.byteLength(JSON.stringify(listLocal), "utf8");
    expect(naive).toBeLessThanOrEqual(MAX_BYTES_DAS_FONTES);
    expect(tamanhoComoJsonb(listLocal)).toBeGreaterThan(MAX_BYTES_DAS_FONTES);
    expect(fontesSchema.safeParse(listLocal).success).toBe(false);
  });

  it("counts bytes rather than characters", () => {
    const listLocal2 = Array.from({ length: 100 }, (_, i) => sourceFull(i, Array(22).fill("é".repeat(64))));
    expect(JSON.stringify(listLocal2).length).toBeLessThanOrEqual(240000);
    expect(tamanhoComoJsonb(listLocal2)).toBeGreaterThanOrEqual(280000);
    expect(fontesSchema.safeParse(listLocal2).success).toBe(false);
  });

  it("MAX_BYTES_DAS_FONTES matches migration 0618 CHECK", () => {
    const sql = readFileSync("supabase/migrations/20261009071741_0618_banco_externo_fontes_liberadas.sql", "utf8");
    const matched = /octet_length\(sources::text\)\s*<=\s*(\d+)/.exec(sql);
    expect(matched?.[1]).toBe(String(MAX_BYTES_DAS_FONTES));
  });
});
