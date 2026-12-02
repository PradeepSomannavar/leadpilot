import { beforeEach, describe, expect, it, vi } from "vitest";

const { criarPool: createPoolLocal, criarConexao: createConnectionLocal } = vi.hoisted(() => ({
  criarPool: vi.fn(),
  criarConexao: vi.fn(),
}));
vi.mock("mysql2/promise", () => ({ default: { createPool: createPoolLocal, createConnection: createConnectionLocal } }));

import {
  configMysql,
  consultarMysql,
  fecharPoolMysql,
  fecharTodosOsPoolsMysql,
  obterPoolMysql,
  testarConexaoMysql,
  type PoolMysql,
} from "./conexao";
import type { ConexaoExterna } from "../../types";

function connection(extra: Partial<ConexaoExterna> = {}): ConexaoExterna {
  return {
    id: "conn-1",
    organizationId: "org-1",
    dbType: "mysql",
    label: "WP",
    host: "db.exemplo.com",
    port: 3306,
    database: "wp",
    username: "leitor",
    password: "segredo",
    sslMode: "require",
    maxRows: 200,
    maxFilters: 20,
    maxResponseBytes: 30_000,
    chaveDoCliente: null,
    sourceMode: "all",
    fontes: [],
    versao: "v1",
    ...extra,
  };
}

function connectionBorrowed(failureIn?: string) {
  const calls: string[] = [];
  const borrowed = {
    chamadas: calls,
    release: vi.fn(),
    query: vi.fn(async (sql: string) => {
      calls.push(sql);
      if (failureIn && sql.startsWith(failureIn)) throw new Error("falhou");
      return [[], []];
    }),
    execute: vi.fn(async (sql: string, values: unknown[]) => {
      calls.push(`EXECUTE ${sql} ${JSON.stringify(values)}`);
      if (failureIn === "EXECUTE") throw new Error("falhou");
      return [[{ id: 1 }], [{ name: "id" }]];
    }),
  };
  return borrowed;
}

beforeEach(() => {
  createPoolLocal.mockReset();
  createConnectionLocal.mockReset();
});

describe("configMysql", () => {
  it("follows spec: no LOAD DATA LOCAL or multiple statements; text dates/big numbers; PostgreSQL limits", () => {
    const c = configMysql(connection());
    expect(c).toMatchObject({
      host: "db.exemplo.com",
      port: 3306,
      user: "leitor",
      password: "segredo",
      database: "wp",
      connectionLimit: 2,
      connectTimeout: 5_000,
      idleTimeout: 30_000,
      multipleStatements: false,
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    });
    expect(c.flags).toEqual(["-LOCAL_FILES"]);
  });

  it("TLS: disable omits ssl; prefer/require encrypt without verification; verify-* verify", () => {
    expect("ssl" in configMysql(connection({ sslMode: "disable" }))).toBe(false);
    expect(configMysql(connection({ sslMode: "prefer" })).ssl).toEqual({ rejectUnauthorized: false });
    expect(configMysql(connection({ sslMode: "require" })).ssl).toEqual({ rejectUnauthorized: false });
    expect(configMysql(connection({ sslMode: "verify-ca" })).ssl).toEqual({ rejectUnauthorized: true });
    expect(configMysql(connection({ sslMode: "verify-full" })).ssl).toEqual({ rejectUnauthorized: true });
  });
});

describe("obterPoolMysql — cache and invalidation", () => {
  it("same connection reuses pool; changed version, host or credentials replace it", async () => {
    const endLocal = vi.fn(async () => undefined);
    createPoolLocal.mockImplementation(() => ({ end: endLocal }));
    await fecharTodosOsPoolsMysql();
    const a = obterPoolMysql(connection());
    expect(obterPoolMysql(connection())).toBe(a);
    expect(createPoolLocal).toHaveBeenCalledTimes(1);
    const b = obterPoolMysql(connection({ versao: "v2" }));
    expect(b).not.toBe(a);
    expect(endLocal).toHaveBeenCalledTimes(1);
    await fecharPoolMysql("conn-1");
    expect(endLocal).toHaveBeenCalledTimes(2);
  });
});

describe("consultarMysql — read-only on every acquisition", () => {
  it("applies guards, starts READ ONLY transaction, executes prepared query and commits", async () => {
    const borrowedLocal = connectionBorrowed();
    const pool: PoolMysql = { getConnection: async () => borrowedLocal as never, end: async () => undefined };
    const r = await consultarMysql(pool, "select 1 where x = ?", ["a", undefined]);
    expect(borrowedLocal.chamadas).toEqual([
      "SET SESSION max_execution_time = 10000",
      "SET SESSION lock_wait_timeout = 5",
      "START TRANSACTION READ ONLY",
      'EXECUTE select 1 where x = ? ["a",null]',
      "COMMIT",
    ]);
    expect(r.rows).toEqual([{ id: 1 }]);
    expect(r.fields.map((f) => f.name)).toEqual(["id"]);
    expect(borrowedLocal.release).toHaveBeenCalledTimes(1);
  });

  it("failed queries roll back and ALWAYS return connection to pool", async () => {
    const borrowedLocal2 = connectionBorrowed("EXECUTE");
    const pool: PoolMysql = { getConnection: async () => borrowedLocal2 as never, end: async () => undefined };
    await expect(consultarMysql(pool, "select 1", [])).rejects.toThrow("falhou");
    expect(borrowedLocal2.chamadas).toContain("ROLLBACK");
    expect(borrowedLocal2.chamadas).not.toContain("COMMIT");
    expect(borrowedLocal2.release).toHaveBeenCalledTimes(1);
  });
});

describe("testarConexaoMysql", () => {
  function connectionOfTest(rowsOfGrants: string[] | Error) {
    const callsLocal: string[] = [];
    const c = {
      end: vi.fn(async () => undefined),
      on: vi.fn(),
      query: vi.fn(async (sql: string) => {
        callsLocal.push(sql);
        if (sql === "SHOW GRANTS") {
          if (rowsOfGrants instanceof Error) throw rowsOfGrants;
          return [rowsOfGrants.map((g) => ({ "Grants for u@%": g })), []];
        }
        return [[{ 1: 1 }], []];
      }),
    };
    createConnectionLocal.mockResolvedValue(c);
    return { c, chamadas: callsLocal };
  }

  it("read-only users succeed without warning; disposable connection closes", async () => {
    const { c } = connectionOfTest(["GRANT SELECT ON `wp`.`v` TO `u`@`%`"]);
    await expect(testarConexaoMysql(connection())).resolves.toEqual({ ok: true });
    expect(c.end).toHaveBeenCalledTimes(1);
  });

  it("writable users succeed WITH warning", async () => {
    connectionOfTest(["GRANT ALL PRIVILEGES ON `wp`.* TO `u`@`%`"]);
    const r = await testarConexaoMysql(connection());
    expect(r.ok).toBe(true);
    expect(r.ok && r.aviso).toContain("This database user can write.");
  });

  it("denied SHOW GRANTS still succeeds with unchecked-permissions warning", async () => {
    connectionOfTest(new Error("denied"));
    const r = await testarConexaoMysql(connection());
    expect(r.ok).toBe(true);
    expect(r.ok && r.aviso).toContain("I couldn't check this user's privileges.");
  });

  it("connection failure returns short password-free error without leaking connection", async () => {
    createConnectionLocal.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:3306\n    at ..."));
    const r = await testarConexaoMysql(connection());
    expect(r).toEqual({ ok: false, erro: "connect ECONNREFUSED 10.0.0.1:3306" });
    expect(JSON.stringify(r)).not.toContain("segredo");
  });
});
