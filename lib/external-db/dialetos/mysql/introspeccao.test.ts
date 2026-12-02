import { beforeEach, describe, expect, it, vi } from "vitest";

const { consultarMock: queryMock } = vi.hoisted(() => ({ consultarMock: vi.fn() }));
vi.mock("./conexao", () => ({ consultarMysql: queryMock }));

import { colunasDaTabelaMysql, descreverTabelaMysql, listarTabelasMysql } from "./introspeccao";
import type { PoolMysql } from "./conexao";

const POOL = {} as PoolMysql;

function row(extra: Record<string, unknown> = {}) {
  return {
    schema: "wp",
    nome: "pedidos",
    tipo: "BASE TABLE",
    coluna: "id",
    tipo_dado: "int",
    nulavel: "NO",
    posicao: 1,
    chave_primaria: "id",
    estimativa: 120,
    ...extra,
  };
}

beforeEach(() => queryMock.mockReset());

describe("listarTabelasMysql", () => {
  it("pins database using parameters, never concatenation, with lowercase aliases", async () => {
    queryMock.mockResolvedValue({ rows: [], fields: [] });
    await listarTabelasMysql(POOL, "wp");
    const [, sql, values] = queryMock.mock.calls[0]!;
    expect(values).toEqual(["wp", "wp"]);
    expect(sql).toContain("c.table_schema = ?");
    expect(sql).toContain("as `schema`");
    expect(sql).toContain("information_schema.statistics");
    expect(sql).toContain("'PRIMARY'");
    expect(sql).not.toContain("'wp'"); // o nome do banco nunca é concatenado
  });

  it("groups columns by table and converts types, PK and estimates", async () => {
    queryMock.mockResolvedValue({
      rows: [
        row(),
        row({ coluna: "total", tipo_dado: "decimal", nulavel: "YES", posicao: 2 }),
        row({ nome: "v_pedidos", tipo: "VIEW", chave_primaria: null, estimativa: 0, coluna: "id" }),
      ],
      fields: [],
    });
    const tables = await listarTabelasMysql(POOL, "wp");
    expect(tables).toHaveLength(2);
    expect(tables[0]).toEqual({
      schema: "wp",
      nome: "pedidos",
      tipo: "tabela",
      colunas: [
        { nome: "id", tipo: "int", nulavel: false, posicao: 1 },
        { nome: "total", tipo: "decimal", nulavel: true, posicao: 2 },
      ],
      chavePrimaria: ["id"],
      estimativaLinhas: 120,
    });
    expect(tables[1]).toMatchObject({ nome: "v_pedidos", tipo: "view", chavePrimaria: [], estimativaLinhas: 0 });
  });

  it("comma-separated composite PK becomes a list in index order", async () => {
    queryMock.mockResolvedValue({ rows: [row({ chave_primaria: "org_id,id" })], fields: [] });
    const [t] = await listarTabelasMysql(POOL, "wp");
    expect(t!.chavePrimaria).toEqual(["org_id", "id"]);
  });
});

describe("descreverTabelaMysql / colunasDaTabelaMysql", () => {
  it("schemas different from connection database are absent without querying", async () => {
    await expect(descreverTabelaMysql(POOL, "wp", "mysql", "user")).resolves.toBeNull();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("describes existing database tables; missing returns null; columns become Set", async () => {
    queryMock.mockResolvedValueOnce({ rows: [row(), row({ coluna: "total", posicao: 2 })], fields: [] });
    const d = await descreverTabelaMysql(POOL, "wp", "wp", "pedidos");
    expect(d?.nome).toBe("pedidos");
    expect(queryMock.mock.calls[0]![2]).toEqual(["wp", "wp", "pedidos"]);

    queryMock.mockResolvedValueOnce({ rows: [], fields: [] });
    await expect(descreverTabelaMysql(POOL, "wp", "wp", "nada")).resolves.toBeNull();

    queryMock.mockResolvedValueOnce({ rows: [row(), row({ coluna: "total", posicao: 2 })], fields: [] });
    await expect(colunasDaTabelaMysql(POOL, "wp", "wp", "pedidos")).resolves.toEqual(new Set(["id", "total"]));
  });
});
