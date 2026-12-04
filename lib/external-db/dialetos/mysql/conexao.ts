/** Pool, consulta SOMENTE LEITURA e teste de conexão do MySQL. */
import mysql from "mysql2/promise";
import type { PoolOptions } from "mysql2/promise";

import { logger } from "@/lib/logger";

import { interpretarGrants, AVISO_SEM_CONFERIR } from "./grants";
import type { ResultadoDeTeste } from "../../conexao";
import type { ConexaoExterna, ModoTls } from "../../types";

const MAX_POOLS = 32;
const MAX_CONNECTIONS_BY_POOL = 2;
const CONNECTION_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 30_000;
const MAX_EXECUTION_TIME_MS = 10_000;
const LOCK_WAIT_TIMEOUT_S = 5;


export interface ConexaoEmprestada {
  query(sql: string): Promise<unknown>;
  execute(sql: string, values: unknown[]): Promise<[unknown, Array<{ name: string }>]>;
  release(): void;
}

export interface PoolMysql {
  getConnection(): Promise<ConexaoEmprestada>;
  end(): Promise<void>;
}

type Input = { chave: string; pool: PoolMysql };
const pools = new Map<string, Input>();

function keyFromConnection(c: ConexaoExterna): string {
  return [c.id, c.versao, c.dbType, c.host, c.port, c.database, c.username, c.sslMode].join("\u0000");
}

function sslFor(mode: ModoTls): PoolOptions["ssl"] | undefined {
  switch (mode) {
    case "disable":
      return undefined;
    case "prefer":
    case "require":
      return { rejectUnauthorized: false };
    case "verify-ca":
    case "verify-full":
      return { rejectUnauthorized: true };
  }
}


export function configMysql(c: ConexaoExterna): PoolOptions {
  const ssl = sslFor(c.sslMode);
  return {
    host: c.host,
    port: c.port,
    user: c.username,
    password: c.password,
    database: c.database,
    ...(ssl === undefined ? {} : { ssl }),
    connectionLimit: MAX_CONNECTIONS_BY_POOL,
    connectTimeout: CONNECTION_TIMEOUT_MS,
    idleTimeout: IDLE_TIMEOUT_MS,

    flags: ["-LOCAL_FILES"],
    multipleStatements: false,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  };
}

function evictIfNecessary(): void {
  while (pools.size > MAX_POOLS) {
    const first = pools.keys().next().value as string | undefined;
    if (first === undefined) return;
    const input = pools.get(first);
    pools.delete(first);
    if (input) void input.pool.end().catch(() => undefined);
  }
}


export function obterPoolMysql(c: ConexaoExterna): PoolMysql {
  const key = keyFromConnection(c);
  const existing = pools.get(c.id);
  if (existing && existing.chave === key) {
    pools.delete(c.id);
    pools.set(c.id, existing); // toque de LRU
    return existing.pool;
  }
  if (existing) {
    pools.delete(c.id);
    void existing.pool.end().catch(() => undefined);
  }
  const pool = mysql.createPool(configMysql(c)) as unknown as PoolMysql;
  pools.set(c.id, { chave: key, pool });
  evictIfNecessary();
  return pool;
}

export async function fecharPoolMysql(connectionId: string): Promise<void> {
  const inputLocal = pools.get(connectionId);
  if (!inputLocal) return;
  pools.delete(connectionId);
  await inputLocal.pool.end().catch(() => undefined);
}

export async function fecharTodosOsPoolsMysql(): Promise<void> {
  const inputs = [...pools.values()];
  pools.clear();
  await Promise.all(inputs.map((e) => e.pool.end().catch(() => undefined)));
}

export interface ResultadoMysql<T> {
  rows: T[];
  fields: Array<{ name: string }>;
}

/**
 * Roda um SELECT dentro de `START TRANSACTION READ ONLY`, com as travas de tempo
 * refeitas neste empréstimo.
 */
export async function consultarMysql<T = Record<string, unknown>>(
  pool: PoolMysql,
  sql: string,
  values: unknown[] = [],
): Promise<ResultadoMysql<T>> {
  const conexao = await pool.getConnection();
  try {
    await conexao.query(`SET SESSION max_execution_time = ${MAX_EXECUTION_TIME_MS}`);
    await conexao.query(`SET SESSION lock_wait_timeout = ${LOCK_WAIT_TIMEOUT_S}`);
    await conexao.query("START TRANSACTION READ ONLY");

    const [rows, fields] = await conexao.execute(sql, values.map((v) => (v === undefined ? null : v)));
    await conexao.query("COMMIT");
    return { rows: rows as T[], fields };
  } catch (err) {
    await conexao.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    conexao.release();
  }
}

function messageHolds(err: unknown): string {
  if (err instanceof Error) {
    // Primeira linha, truncada: o erro do driver pode citar host/porta, nunca a senha.
    return (err.message.split("\n", 1)[0] ?? "erro desconhecido").slice(0, 300);
  }
  return "erro desconhecido";
}


export async function testarConexaoMysql(c: ConexaoExterna): Promise<ResultadoDeTeste> {
  let cliente: Awaited<ReturnType<typeof mysql.createConnection>> | null = null;
  try {
    cliente = await mysql.createConnection(configMysql(c));
    cliente.on("error", () => undefined);
    await cliente.query("SELECT 1");
    let aviso: string | null;
    try {
      const [rowsLocal] = (await cliente.query("SHOW GRANTS")) as unknown as [Array<Record<string, unknown>>, unknown];
      aviso = interpretarGrants(
        rowsLocal.map((l) => String(Object.values(l)[0] ?? "")),
        c.database,
      );
    } catch (err) {
      logger.warn("[external-db.mysql] SHOW GRANTS falhou", { connectionId: c.id, erro: messageHolds(err) });
      aviso = AVISO_SEM_CONFERIR;
    }
    return aviso === null ? { ok: true } : { ok: true, aviso };
  } catch (err) {
    return { ok: false, erro: messageHolds(err) };
  } finally {
    await cliente?.end().catch(() => undefined);
  }
}
