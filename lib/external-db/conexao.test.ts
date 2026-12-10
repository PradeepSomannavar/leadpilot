import { afterEach, describe, expect, it } from "vitest";

import { closePool, closeAllPools, getPool } from "./connection";
import type { ExternalConnection } from "./types";

function connection(over: Partial<ExternalConnection> = {}): ExternalConnection {
  return {
    id: "conn-1",
    organizationId: "org-1",
    dbType: "postgres",
    label: "X",
    host: "localhost",
    port: 5432,
    database: "db",
    username: "u",
    password: "p",
    sslMode: "disable",
    maxRows: 200,
    maxFilters: 20,
    maxResponseBytes: 30_000,
    chaveDoCliente: null,
    sourceMode: "all",
    fontes: [],
    versao: "2026-09-11T00:00:00.000Z",
    ...over,
  };
}

afterEach(async () => {
  await closeAllPools();
});

describe("obterPool — cache and invalidation", () => {
  it("reuses the SAME pool for the same connection", () => {
    expect(getPool(connection())).toBe(getPool(connection()));
  });

  it("recreates pool when updated_at changes after credential edits", () => {
    const before = getPool(connection());
    const after = getPool(connection({ versao: "2026-09-12T00:00:00.000Z" }));
    expect(after).not.toBe(before);
  });

  it("recreates pool when the same connection changes host", () => {
    const beforeLocal = getPool(connection());
    const afterLocal = getPool(connection({ host: "outro.exemplo.com" }));
    expect(afterLocal).not.toBe(beforeLocal);
  });

  it("fecharPool discards cache; next use opens another pool", async () => {
    const beforeLocal2 = getPool(connection());
    await closePool("conn-1");
    expect(getPool(connection())).not.toBe(beforeLocal2);
  });

  it("different connections have different pools", () => {
    const a = getPool(connection({ id: "a" }));
    const b = getPool(connection({ id: "b" }));
    expect(a).not.toBe(b);
  });
});
