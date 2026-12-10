import { beforeEach, describe, expect, it, vi } from "vitest";

const { consultarMock: queryMock } = vi.hoisted(() => ({ consultarMock: vi.fn() }));
vi.mock("./connection", () => ({ queryMysql: queryMock }));

import { InvalidReadError } from "../../montagem";
import { readMysqlTable } from "./read";
import type { PoolMysql } from "./connection";
import type { ReadRequest } from "../../types";

const POOL = {} as PoolMysql;
const ALLOWED = new Set(["id", "nome", "foto"]);
const request = (extra: Partial<ReadRequest> = {}): ReadRequest => ({
  schema: "wp",
  tabela: "pedidos",
  colunas: ["id", "nome"],
  filtros: [],
  limite: 50,
  offset: 0,
  ...extra,
});

beforeEach(() => queryMock.mockReset());

describe("lerTabelaMysql", () => {
  it("builds MySQL SELECT and returns columns, rows, limit and offset", async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 1, nome: "a" }], fields: [{ name: "id" }, { name: "nome" }] });
    const r = await readMysqlTable(POOL, "wp", request({ filtros: [{ coluna: "nome", operador: "eq", valor: "a" }] }), ALLOWED);
    expect(queryMock.mock.calls[0]![1]).toBe("select `id`, `nome` from `wp`.`pedidos` where `nome` = ? limit 50 offset 0");
    expect(queryMock.mock.calls[0]![2]).toEqual(["a"]);
    expect(r).toEqual({ colunas: ["id", "nome"], linhas: [{ id: 1, nome: "a" }], limite: 50, offset: 0 });
  });

  it("binary becomes 0x…, bigint becomes text, huge text truncates", async () => {
    queryMock.mockResolvedValue({
      rows: [{ foto: Buffer.from([0xde, 0xad]), id: 10n, nome: "x".repeat(20_001) }],
      fields: [{ name: "foto" }, { name: "id" }, { name: "nome" }],
    });
    const r = await readMysqlTable(POOL, "wp", request({ colunas: [] }), ALLOWED);
    expect(r.linhas[0]!.foto).toBe("0xdead");
    expect(r.linhas[0]!.id).toBe("10");
    expect(String(r.linhas[0]!.nome)).toContain("truncado");
  });

  it("rejects other schemas before querying", async () => {
    await expect(readMysqlTable(POOL, "wp", request({ schema: "mysql" }), ALLOWED)).rejects.toThrow(InvalidReadError);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("rejects unallowed columns before querying", async () => {
    await expect(readMysqlTable(POOL, "wp", request({ colunas: ["senha"] }), ALLOWED)).rejects.toThrow(/coluna_inexistente/);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
