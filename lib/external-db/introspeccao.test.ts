import type pg from "pg";
import { describe, expect, it } from "vitest";

import { colunasDaTabela, descreverTabela, listarTabelas } from "./introspeccao";

interface CatalogRow {
  schema: string;
  nome: string;
  tipo: string;
  coluna: string;
  tipo_dado: string;
  nulavel: string;
  posicao: number;
  chave_primaria: string[] | string | null;
  estimativa: number;
}


function poolFake(rows: CatalogRow[]) {
  const queries: string[] = [];
  const client = {
    query: async (text: string) => {
      queries.push(text);
      return text.trimStart().startsWith("select")
        ? { rows, fields: [], rowCount: rows.length }
        : { rows: [], fields: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = {
    connect: async () => client,
  } as unknown as pg.Pool;
  return { pool, consultas: queries };
}

const ROWS: CatalogRow[] = [
  { schema: "public", nome: "pedidos", tipo: "BASE TABLE", coluna: "id", tipo_dado: "uuid", nulavel: "NO", posicao: 1, chave_primaria: ["id"], estimativa: 1234.5 },
  { schema: "public", nome: "pedidos", tipo: "BASE TABLE", coluna: "total", tipo_dado: "numeric", nulavel: "YES", posicao: 2, chave_primaria: ["id"], estimativa: 1234.5 },
  { schema: "vendas", nome: "resumo", tipo: "VIEW", coluna: "mes", tipo_dado: "text", nulavel: "YES", posicao: 1, chave_primaria: null, estimativa: -1 },


  { schema: "public", nome: "legado", tipo: "BASE TABLE", coluna: "id", tipo_dado: "uuid", nulavel: "NO", posicao: 1, chave_primaria: "{id}", estimativa: 5 },
  { schema: "public", nome: "composta", tipo: "BASE TABLE", coluna: "org", tipo_dado: "uuid", nulavel: "NO", posicao: 1, chave_primaria: "{org,seq}", estimativa: 5 },
];

describe("live introspection", () => {
  it("groups table columns and maps types", async () => {
    const { pool } = poolFake(ROWS);
    const tables = await listarTabelas(pool);
    expect(tables).toHaveLength(4);

    const requests = tables.find((t) => t.nome === "pedidos");
    expect(requests?.schema).toBe("public");
    expect(requests?.tipo).toBe("tabela");
    expect(requests?.colunas.map((c) => c.nome)).toEqual(["id", "total"]);
    expect(requests?.colunas[0]?.nulavel).toBe(false);
    expect(requests?.colunas[1]?.nulavel).toBe(true);
    expect(requests?.chavePrimaria).toEqual(["id"]);
    expect(requests?.estimativaLinhas).toBe(1235);

    const summary = tables.find((t) => t.nome === "resumo");
    expect(summary?.tipo).toBe("view");
    expect(summary?.chavePrimaria).toEqual([]);

    expect(summary?.estimativaLinhas).toBe(0);
  });

  it("PK is ALWAYS string[]; driver array literals also convert", async () => {
    const { pool } = poolFake(ROWS);
    const tablesLocal = await listarTabelas(pool);
    expect(tablesLocal.find((t) => t.nome === "legado")?.chavePrimaria).toEqual(["id"]);
    expect(tablesLocal.find((t) => t.nome === "composta")?.chavePrimaria).toEqual(["org", "seq"]);
  });

  it("descreverTabela returns requested table or null", async () => {
    const { pool } = poolFake(ROWS);
    await expect(descreverTabela(pool, "public", "pedidos")).resolves.toMatchObject({
      schema: "public",
      nome: "pedidos",
    });

    const empty = poolFake([]);
    await expect(descreverTabela(empty.pool, "public", "nao_existe")).resolves.toBeNull();
  });

  it("colunasDaTabela returns columns or null for missing tables", async () => {
    const { pool } = poolFake(ROWS);
    await expect(colunasDaTabela(pool, "public", "pedidos")).resolves.toEqual(new Set(["id", "total"]));

    const emptyLocal = poolFake([]);
    await expect(colunasDaTabela(emptyLocal.pool, "public", "nao_existe")).resolves.toBeNull();
  });

  it("reads use read-only transactions", async () => {
    const { pool, consultas: queriesLocal } = poolFake(ROWS);
    await listarTabelas(pool);
    expect(queriesLocal[0]).toBe("begin read only");
    expect(queriesLocal[queriesLocal.length - 1]).toBe("commit");
  });
});
