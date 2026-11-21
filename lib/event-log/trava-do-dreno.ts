/** UM DRENO POR VEZ — a trava de PASSADA do `event_log` (issue #2235). */
import type pg from "pg";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { drainEventLog, type DrainSummary } from "@/lib/event-log/drain";
import { logger } from "@/lib/logger";

/**
 * A chave é CONSTANTE de propósito: a passada é global (a fila de todas as
 * organizações), não uma por organização.
 */
const CHAVE_DA_PASSADA = "event-log:drain";

export interface TravaDaPassada {
  /** `true` só quando ESTA passada é a dona do dreno agora. */
  pega: boolean;
  /** `outro_dreno` — outro agendador está drenando; esta passada não faz nada. */
  motivo: "outro_dreno" | "sem_conexao" | null;
  /** Idempotente: chamar duas vezes não estraga nada. */
  liberar(): Promise<void>;
}

/** O que a rota responde quando outra passada está drenando — 200, nunca 409. */
export interface ResumoPulado {
  ok: true;
  pulado: "outro_dreno";
}

/**
 * O pool da conexão direta, ou `null` quando a instalação não tem
 * `SUPABASE_DB_URL`. Nunca lança: quem chama decide o que fazer sem trava.
 */
export function poolDoDreno(): pg.Pool | null {
  try {
    return getRequestPool();
  } catch {
    return null;
  }
}

/** Pega a trava de passada numa conexão DEDICADA do pool. Nunca lança. */
export async function pegarTravaDoDreno(pool: pg.Pool | null): Promise<TravaDaPassada> {
  if (!pool) return { pega: false, motivo: "sem_conexao", liberar: async () => {} };

  let cliente: pg.PoolClient;
  try {
    cliente = await pool.connect();
  } catch (err) {
    logger.warn("[event-log.drain] sem conexão para a trava — passada segue sem serializar", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { pega: false, motivo: "sem_conexao", liberar: async () => {} };
  }

  let pega = false;
  try {
    const { rows } = await cliente.query<{ locked: boolean }>(
      "select pg_try_advisory_lock(hashtextextended($1, 0)) as locked",
      [CHAVE_DA_PASSADA],
    );
    pega = rows[0]?.locked === true;
  } catch (err) {
    logger.warn("[event-log.drain] pg_try_advisory_lock falhou — passada segue sem serializar", {
      error: err instanceof Error ? err.message : String(err),
    });
    // Estado da conexão é incerto: ela NÃO volta ao pool.
    cliente.release(err instanceof Error ? err : new Error(String(err)));
    return { pega: false, motivo: "sem_conexao", liberar: async () => {} };
  }

  if (!pega) {
    cliente.release();
    return { pega: false, motivo: "outro_dreno", liberar: async () => {} };
  }

  return {
    pega: true,
    motivo: null,
    liberar: async () => {
      let erroNoUnlock: Error | undefined;
      try {
        await cliente.query("select pg_advisory_unlock(hashtextextended($1, 0))", [CHAVE_DA_PASSADA]);
      } catch (err) {
        // Como em `withProspectingLock` (#2624): o lock de sessão só morre com a
        // conexão.
        erroNoUnlock = err instanceof Error ? err : new Error(String(err));
      }
      cliente.release(erroNoUnlock);
    },
  };
}

/** A passada do cron: trava → drena → solta. É o ÚNICO caminho que a rota usa. */
export async function drenarSozinho(
  admin: Parameters<typeof drainEventLog>[0],
  opts: {
    limit?: number;
    varrerPresos?: boolean;
    pool?: pg.Pool | null;
  } = {},
): Promise<DrainSummary | ResumoPulado> {
  const pool = opts.pool === undefined ? poolDoDreno() : opts.pool;
  const trava = await pegarTravaDoDreno(pool);

  if (!trava.pega && trava.motivo === "outro_dreno") {
    logger.info("[event-log.drain] outra passada está drenando — esta não toca a fila");
    return { ok: true, pulado: "outro_dreno" };
  }

  try {
    return await drainEventLog(admin, { limit: opts.limit, varrerPresos: opts.varrerPresos });
  } finally {
    await trava.liberar();
  }
}
