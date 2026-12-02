import { beforeEach, describe, expect, it, vi } from "vitest";

const { obterPoolMock: getPoolMock, testarPg: checkPg, fecharPg: closePg, fecharTodosPg: closeAllPg } = vi.hoisted(() => ({
  obterPoolMock: vi.fn(() => ({ marca: "pool" })),
  testarPg: vi.fn(async () => ({ ok: true as const })),
  fecharPg: vi.fn(async () => undefined),
  fecharTodosPg: vi.fn(async () => undefined),
}));

vi.mock("./conexao", () => ({
  obterPool: getPoolMock,
  testarConexao: checkPg,
  fecharPool: closePg,
  fecharTodosOsPools: closeAllPg,
}));

const { criarDialetoMysqlMock: createDialectMysqlMock, testarMysql: checkMysql, fecharMysql: closeMysql, fecharTodosMysql: closeAllMysql } = vi.hoisted(() => ({
  criarDialetoMysqlMock: vi.fn(() => ({ marca: "dialeto-mysql" })),
  testarMysql: vi.fn(async () => ({ ok: true as const, aviso: "cuidado" })),
  fecharMysql: vi.fn(async () => undefined),
  fecharTodosMysql: vi.fn(async () => undefined),
}));
vi.mock("./dialetos/mysql/dialeto", () => ({ criarDialetoMysql: createDialectMysqlMock }));
vi.mock("./dialetos/mysql/conexao", () => ({
  testarConexaoMysql: checkMysql,
  fecharPoolMysql: closeMysql,
  fecharTodosOsPoolsMysql: closeAllMysql,
}));

import { abrirDialeto, driverDe, fecharPool, fecharTodosOsPools, testarConexao } from "./drivers";
import type { ConexaoExterna } from "./types";

const CONNECTION: ConexaoExterna = {
  id: "conn-1",
  organizationId: "org-1",
  dbType: "postgres",
  label: "Outro CRM",
  host: "db.exemplo.com",
  port: 5432,
  database: "outro_crm",
  username: "leitor",
  password: "segredo",
  sslMode: "require",
  maxRows: 200,
  maxFilters: 20,
  maxResponseBytes: 30_000,
  chaveDoCliente: null,
  sourceMode: "all",
  fontes: [],
  versao: "2026-10-08T00:00:00.000Z",
};

beforeEach(() => {
  getPoolMock.mockClear();
  checkPg.mockClear();
  closePg.mockClear();
  closeAllPg.mockClear();
  createDialectMysqlMock.mockClear();
  checkMysql.mockClear();
  closeMysql.mockClear();
  closeAllMysql.mockClear();
});

describe("driver registry", () => {
  it("PostgreSQL abrirDialeto returns read dialect bound to connection pool", () => {
    const dialect = abrirDialeto(CONNECTION);
    expect(getPoolMock).toHaveBeenCalledTimes(1);
    expect(getPoolMock).toHaveBeenCalledWith(CONNECTION);
    for (const method of ["listarTabelas", "colunasDaTabela", "lerTabela", "catalogoCompleto"] as const) {
      expect(typeof dialect[method]).toBe("function");
    }
  });

  it("source rules come from connection; list mode excludes unlisted sources before database", async () => {
    const dialectLocal = abrirDialeto({ ...CONNECTION, sourceMode: "list", fontes: [] });

    await expect(dialectLocal.colunasDaTabela("public", "pedidos")).resolves.toBeNull();
  });

  it("testarConexao delegates to connection driver", async () => {
    await expect(testarConexao(CONNECTION)).resolves.toEqual({ ok: true });
    expect(checkPg).toHaveBeenCalledWith(CONNECTION);
  });

  it("fecharPool delegates to installed driver", async () => {
    await fecharPool("conn-1");
    expect(closePg).toHaveBeenCalledWith("conn-1");
  });

  it("fecharTodosOsPools delegates to installed driver", async () => {
    await fecharTodosOsPools();
    expect(closeAllPg).toHaveBeenCalledTimes(1);
  });

  it("MySQL abrirDialeto calls criarDialetoMysql with connection and rules without PostgreSQL pool", () => {
    const dialectLocal2 = abrirDialeto({ ...CONNECTION, dbType: "mysql" });
    expect(dialectLocal2).toEqual({ marca: "dialeto-mysql" });
    expect(createDialectMysqlMock).toHaveBeenCalledWith({ ...CONNECTION, dbType: "mysql" }, { modo: "all", fontes: [] });
    expect(getPoolMock).not.toHaveBeenCalled();
  });

  it("MySQL testarConexao forwards driver result and warning without PostgreSQL test", async () => {
    await expect(testarConexao({ ...CONNECTION, dbType: "mysql" })).resolves.toEqual({ ok: true, aviso: "cuidado" });
    expect(checkMysql).toHaveBeenCalledWith({ ...CONNECTION, dbType: "mysql" });
    expect(checkPg).not.toHaveBeenCalled();
  });

  it("fecharPool closes BOTH engines", async () => {
    await fecharPool("conn-1");
    expect(closePg).toHaveBeenCalledWith("conn-1");
    expect(closeMysql).toHaveBeenCalledWith("conn-1");
  });

  it("fecharTodosOsPools closes BOTH engines", async () => {
    await fecharTodosOsPools();
    expect(closeAllPg).toHaveBeenCalledTimes(1);
    expect(closeAllMysql).toHaveBeenCalledTimes(1);
  });

  it("driverDe('mysql') does NOT throw; driver is installed", () => {
    expect(() => driverDe("mysql")).not.toThrow();
  });
});
