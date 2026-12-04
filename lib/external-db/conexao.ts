/** Pool de conexões com o banco externo — e a transversal de SOMENTE LEITURA. */
import pg from "pg";

import { logger } from "@/lib/logger";

import type { ConexaoExterna, ModoTls } from "./types";

const MAX_POOLS = 32;
const MAX_CONNECTIONS_BY_POOL = 2;
const CONNECTION_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 30_000;
const STATEMENT_TIMEOUT_MS = 10_000;
const LOCK_TIMEOUT_MS = 5_000;
const IDLE_TX_TIMEOUT_MS = 15_000;

type Input = { chave: string; pool: pg.Pool };
const pools = new Map<string, Input>();

function keyFromConnection(c: ConexaoExterna): string {
  return [c.id, c.versao, c.host, c.port, c.database, c.username, c.sslMode].join("\u0000");
}

function sslFor(mode: ModoTls): pg.PoolConfig["ssl"] {
  switch (mode) {
    case "disable":
      return false;
    case "prefer":
    case "require":


      return { rejectUnauthorized: false };
    case "verify-ca":
    case "verify-full":
      return { rejectUnauthorized: true };
  }
}

function configOf(c: ConexaoExterna): pg.PoolConfig {
  return {
    host: c.host,
    port: c.port,
    database: c.database,
    user: c.username,
    password: c.password,
    ssl: sslFor(c.sslMode),
    max: MAX_CONNECTIONS_BY_POOL,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    application_name: "external-db-readonly",
  };
}

function handlerOfError(connectionId: string): (err: Error) => void {
  return (err: Error) => {
    const erro = (err.message.split("\n", 1)[0] ?? "").slice(0, 300);
    logger.warn("[external-db.pool] conexão caiu — recria no próximo uso", { connectionId, erro });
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


export function obterPool(c: ConexaoExterna): pg.Pool {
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
  const pool = new pg.Pool(configOf(c));
  pool.on("connect", (client) => client.on("error", handlerOfError(c.id)));
  pool.on("error", () => undefined);
  pools.set(c.id, { chave: key, pool });
  evictIfNecessary();
  return pool;
}


export async function fecharPool(connectionId: string): Promise<void> {
  const inputLocal = pools.get(connectionId);
  if (!inputLocal) return;
  pools.delete(connectionId);
  await inputLocal.pool.end().catch(() => undefined);
}


export async function fecharTodosOsPools(): Promise<void> {
  const inputs = [...pools.values()];
  pools.clear();
  await Promise.all(inputs.map((e) => e.pool.end().catch(() => undefined)));
}

/**
 * Roda um SELECT dentro de `BEGIN READ ONLY`. A seleção só-leitura é imposta
 * pelo Postgres, não por análise de string:
 */
export async function consultar<T extends pg.QueryResultRow = pg.QueryResultRow>(
  pool: pg.Pool,
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  const client = await pool.connect();


  let errorInTransaction: Error | undefined;
  try {
    await client.query("begin read only");
    await client.query(`set local statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    await client.query(`set local lock_timeout = ${LOCK_TIMEOUT_MS}`);
    await client.query(`set local idle_in_transaction_session_timeout = ${IDLE_TX_TIMEOUT_MS}`);
    const result = await client.query<T>(text, values);
    await client.query("commit");
    return result;
  } catch (err) {

    errorInTransaction = err instanceof Error ? err : new Error(String(err));
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release(errorInTransaction);
  }
}

export type ResultadoDeTeste = { ok: true; aviso?: string } | { ok: false; erro: string };

function messageHolds(err: unknown): string {
  if (err instanceof Error) {
    // Primeira linha, truncada. A senha não aparece em erro do pg; ainda assim
    // não ecoamos o objeto inteiro.
    return (err.message.split("\n", 1)[0] ?? "erro desconhecido").slice(0, 300);
  }
  return "erro desconhecido";
}


export async function testarConexao(c: ConexaoExterna): Promise<ResultadoDeTeste> {
  const client = new pg.Client(configOf(c));


  client.on("error", () => undefined);
  try {
    await client.connect();
    await client.query("select 1");
    return { ok: true };
  } catch (err) {
    return { ok: false, erro: messageHolds(err) };
  } finally {
    await client.end().catch(() => undefined);
  }
}
