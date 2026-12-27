import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  applyToCatalog,
  allowedColumns,
  sourcesSchema,
  readSourcesFromDatabase,
  MAX_SOURCE_BYTES,
  MAX_SOURCES,
  isTableAllowed,
  jsonbSize,
  type Source,
  type SourceRule,
} from "./sources";
import type { ExternalTable } from "./types";

const T = (schema: string, name: string, cols: string[], pk: string[] = ["id"]): ExternalTable => ({
  schema,
  nome: name,
  tipo: "tabela",
  colunas: cols.map((c, i) => ({ nome: c, tipo: "text", nulavel: true, posicao: i + 1 })),
  chavePrimaria: pk,
  estimativaLinhas: 10,
});

const CATALOG: ExternalTable[] = [
  T("public", "clientes", ["id", "nome", "cpf"]),
  T("public", "pedidos", ["id", "status"]),
  T("public", "wp_users", ["id", "user_pass"]),
  T("outro", "pedidos", ["id", "x"]),
];

const f = (schema: string, table: string, columns: string[] | null = null, description = ""): Source => ({
  schema,
  tabela: table,
  colunas: columns,
  descricao: description,
});

const list = (...sources: Source[]): SourceRule => ({ modo: "list", fontes: sources });
const EVERYTHING: SourceRule = { modo: "all", fontes: [] };

describe("fontesSchema", () => {
  it("accepts valid lists and trims whitespace", () => {
    const r = sourcesSchema.parse([{ schema: " public ", tabela: "clientes", colunas: ["id"], descricao: " Quem compra " }]);
    expect(r[0]).toEqual({ schema: "public", tabela: "clientes", colunas: ["id"], descricao: "Quem compra" });
  });

  it("rejects duplicate tables", () => {
    expect(() => sourcesSchema.parse([f("public", "clientes"), f("public", "clientes")])).toThrow();
  });

  it("accepts identical names across schemas", () => {
    expect(() => sourcesSchema.parse([f("public", "pedidos"), f("outro", "pedidos")])).not.toThrow();
  });

  it("rejects empty column lists; null means all", () => {
    expect(() => sourcesSchema.parse([f("public", "clientes", [])])).toThrow();
  });

  it("rejects descriptions over 300 characters, extra fields and over 200 sources", () => {
    expect(() => sourcesSchema.parse([f("public", "a", null, "x".repeat(301))])).toThrow();
    expect(() => sourcesSchema.parse([{ ...f("public", "a"), extra: 1 }])).toThrow();
    const remaining = Array.from({ length: MAX_SOURCES + 1 }, (_, i) => f("public", `t${i}`));
    expect(() => sourcesSchema.parse(remaining)).toThrow();
  });
});

describe("lerFontesDoBanco — fails CLOSED", () => {
  it("garbage JSONB returns ok:false, never an empty list opening access", () => {
    expect(readSourcesFromDatabase("não é array")).toEqual({ ok: false });
    expect(readSourcesFromDatabase([{ schema: "public" }])).toEqual({ ok: false });
    expect(readSourcesFromDatabase(null)).toEqual({ ok: false });
  });

  it("valid lists pass", () => {
    expect(readSourcesFromDatabase([f("public", "clientes")])).toEqual({ ok: true, fontes: [f("public", "clientes")] });
  });
});

describe("aplicarAoCatalogo", () => {
  it("all mode returns unchanged catalog for backward compatibility", () => {
    expect(applyToCatalog(EVERYTHING, CATALOG)).toEqual(CATALOG);
  });

  it("list mode returns allowed sources in LIST ORDER", () => {
    const r = applyToCatalog(list(f("public", "pedidos"), f("public", "clientes")), CATALOG);
    expect(r.map((t) => `${t.schema}.${t.nome}`)).toEqual(["public.pedidos", "public.clientes"]);
  });

  it("excludes unlisted wp_users", () => {
    const r = applyToCatalog(list(f("public", "clientes")), CATALOG);
    expect(r.some((t) => t.nome === "wp_users")).toBe(false);
  });

  it("same table across two schemas: only allowed one appears", () => {
    const r = applyToCatalog(list(f("outro", "pedidos")), CATALOG);
    expect(r.map((t) => `${t.schema}.${t.nome}`)).toEqual(["outro.pedidos"]);
  });

  it("column restrictions also hide restricted primary keys", () => {
    const r = applyToCatalog(list(f("public", "clientes", ["nome"])), CATALOG);
    expect(r[0]?.colunas.map((c) => c.nome)).toEqual(["nome"]);
    expect(r[0]?.chavePrimaria).toEqual([]);
  });

  it("administrator descriptions accompany tables; empty descriptions add no field", () => {
    const r = applyToCatalog(list(f("public", "clientes", null, "Quem compra de nós"), f("public", "pedidos")), CATALOG);
    expect(r[0]?.descricao).toBe("Quem compra de nós");
    expect(r[1]).not.toHaveProperty("descricao");
  });

  it("missing source tables are ignored without errors", () => {
    const r = applyToCatalog(list(f("public", "fantasma"), f("public", "clientes")), CATALOG);
    expect(r.map((t) => t.nome)).toEqual(["clientes"]);
  });

  it("empty list mode shows nothing", () => {
    expect(applyToCatalog(list(), CATALOG)).toEqual([]);
  });
});

describe("tabelaLiberada and colunasLiberadas", () => {
  it("all permits every table; list permits exact selected names", () => {
    expect(isTableAllowed(EVERYTHING, "public", "qualquer")).toBe(true);
    expect(isTableAllowed(list(f("public", "clientes")), "public", "clientes")).toBe(true);
    expect(isTableAllowed(list(f("public", "clientes")), "public", "Clients")).toBe(false);
    expect(isTableAllowed(list(f("public", "clientes")), "outro", "clientes")).toBe(false);
  });

  it("colunasLiberadas: missing returns null; all returns everything; restrictions intersect", () => {
    expect(allowedColumns(EVERYTHING, null)).toBeNull();
    expect(allowedColumns(EVERYTHING, CATALOG[0]!)).toEqual(new Set(["id", "nome", "cpf"]));
    expect(allowedColumns(list(f("public", "clientes", ["nome", "inexistente"])), CATALOG[0]!)).toEqual(new Set(["nome"]));
    expect(allowedColumns(list(f("public", "clientes")), CATALOG[0]!)).toEqual(new Set(["id", "nome", "cpf"]));
  });

  it("unlisted tables return null columns even when cataloged", () => {
    expect(allowedColumns(list(f("public", "clientes")), CATALOG[2]!)).toBeNull();
  });
});

describe("byte cap mirrors database CHECK", () => {
  const sourceFull = (i: number, columnsLocal: string[]): Source => ({
    schema: "s",
    tabela: `t${i}`,
    colunas: columnsLocal,
    descricao: "",
  });

  it("tamanhoComoJsonb includes spaces after colons and commas", () => {
    expect(jsonbSize([{ schema: "a", tabela: "b", colunas: null, descricao: "" }])).toBe(66);
    expect(Buffer.byteLength(JSON.stringify([{ schema: "a", tabela: "b", colunas: null, descricao: "" }]), "utf8")).toBe(59);
  });

  it("accented characters count as 2 bytes", () => {
    expect(jsonbSize(["é"])).toBe(6); // `[` + `"é"` (1 + 2 + 1) + `]`
  });

  it("accepts lists just below 256 KiB", () => {
    const below = Array.from({ length: 9 }, (_, i) => sourceFull(i, Array(200).fill("a".repeat(128))));
    expect(jsonbSize(below)).toBeLessThanOrEqual(MAX_SOURCE_BYTES);
    expect(() => sourcesSchema.parse(below)).not.toThrow();
  });

  it("rejects lists just above 256 KiB with Portuguese message", () => {
    const above = Array.from({ length: 10 }, (_, i) => sourceFull(i, Array(200).fill("a".repeat(128))));
    expect(jsonbSize(above)).toBeGreaterThan(MAX_SOURCE_BYTES);
    const read = sourcesSchema.safeParse(above);
    expect(read.success).toBe(false);
    if (!read.success) {
      expect(read.error.issues.map((i) => i.message).join(" ")).toContain("256 KiB");
    }
  });

  it("measures JSONB, not JSON.stringify", () => {
    const listLocal = Array.from({ length: 200 }, (_, i) => sourceFull(i, Array(200).fill("aaa")));
    const naive = Buffer.byteLength(JSON.stringify(listLocal), "utf8");
    expect(naive).toBeLessThanOrEqual(MAX_SOURCE_BYTES);
    expect(jsonbSize(listLocal)).toBeGreaterThan(MAX_SOURCE_BYTES);
    expect(sourcesSchema.safeParse(listLocal).success).toBe(false);
  });

  it("counts bytes rather than characters", () => {
    const listLocal2 = Array.from({ length: 100 }, (_, i) => sourceFull(i, Array(22).fill("é".repeat(64))));
    expect(JSON.stringify(listLocal2).length).toBeLessThanOrEqual(240000);
    expect(jsonbSize(listLocal2)).toBeGreaterThanOrEqual(280000);
    expect(sourcesSchema.safeParse(listLocal2).success).toBe(false);
  });

  it("MAX_SOURCE_BYTES matches the active baseline CHECK", () => {
    const sql = readFileSync("supabase/baseline.sql", "utf8");
    const constraint = sql.split("\n").find((line) => line.includes("CONSTRAINT external_db_connections_sources_check CHECK"));
    const matched = /octet_length\(\(sources\)::text\)\s*<=\s*(\d+)/i.exec(constraint ?? "");
    expect(matched?.[1]).toBe(String(MAX_SOURCE_BYTES));
  });
});
