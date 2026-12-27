
import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { drainEventLog, type DrainSummary } from "@/lib/event-log/drain";
import { logger } from "@/lib/logger";


const KEY_FROM_PASS = "event-log:drain";

export interface DrainPassLock {

  pega: boolean;

  motivo: "outro_dreno" | "sem_conexao" | null;
  /** Idempotente: chamar duas vezes não estraga nada. */
  liberar(): Promise<void>;
}


export interface SkippedSummary {
  ok: true;
  pulado: "outro_dreno";
}


export function poolDoDreno(): pg.Pool | null {
  try {
    return getRequestPool();
  } catch {
    return null;
  }
}


export async function acquireDrainLock(pool: pg.Pool | null): Promise<DrainPassLock> {
  if (!pool) return { pega: false, motivo: "sem_conexao", liberar: async () => {} };

  let customer: pg.PoolClient;
  try {
    customer = await pool.connect();
  } catch (err) {
    logger.warn("[event-log.drain] sem conexão para a trava — passada segue sem serializar", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { pega: false, motivo: "sem_conexao", liberar: async () => {} };
  }

  let gets = false;
  try {
    const { rows } = await customer.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtextextended($1, 0)) as locked",
      [KEY_FROM_PASS],
    );
    gets = rows[0]?.locked === true;
  } catch (err) {
    logger.warn("[event-log.drain] pg_try_advisory_lock falhou — passada segue sem serializar", {
      error: err instanceof Error ? err.message : String(err),
    });

    customer.release(err instanceof Error ? err : new Error(String(err)));
    return { pega: false, motivo: "sem_conexao", liberar: async () => {} };
  }

  if (!gets) {
    customer.release();
    return { pega: false, motivo: "outro_dreno", liberar: async () => {} };
  }

  return {
    pega: true,
    motivo: null,
    liberar: async () => {
      let errorInUnlock: Error | undefined;
      try {
        await customer.query("select pg_advisory_unlock(hashtextextended($1, 0))", [KEY_FROM_PASS]);
      } catch (err) {


        errorInUnlock = err instanceof Error ? err : new Error(String(err));
      }
      customer.release(errorInUnlock);
    },
  };
}


export async function drainExclusively(
  admin: Parameters<typeof drainEventLog>[0],
  opts: {
    limit?: number;
    varrerPresos?: boolean;
    pool?: pg.Pool | null;
  } = {},
): Promise<DrainSummary | SkippedSummary> {
  const pool = opts.pool === undefined ? poolDoDreno() : opts.pool;
  const lock = await acquireDrainLock(pool);

  if (!lock.pega && lock.motivo === "outro_dreno") {
    logger.info("[event-log.drain] outra passada está drenando — esta não toca a fila");
    return { ok: true, pulado: "outro_dreno" };
  }

  try {
    return await drainEventLog(admin, { limit: opts.limit, varrerPresos: opts.varrerPresos });
  } finally {
    await lock.liberar();
  }
}
