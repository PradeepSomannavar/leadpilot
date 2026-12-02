
import type pg from 'pg';

import { adiadoPelaJanelaDeResposta } from '../../pacing/adiados-da-janela';


const COALESCING_JOB_SQL = `select id, payload from job_queue
 where organization_id = $1 and contact_id = $2
   and kind = 'inbound_turn' and status = 'pending' and run_after > now()
   and not (payload ? 'held_run_after')
 limit 1`;


export type DecisaoDeRajada =
  | { tipo: 'coalescido'; jobId: string }
  | {
      tipo: 'enfileirar';
      runAfter: Date | undefined;

      caronaRecusadaEm?: string;
    };


export interface CandidatoDeCarona {
  id: string;

  adiadoPelaJanelaDeResposta: boolean;
}

export async function buscarJobParaCoalescer(
  pool: pg.Pool,
  target: { organizationId: string; contactId: string },
): Promise<CandidatoDeCarona | undefined> {
  const { rows } = await pool.query<{ id: string; payload: unknown }>(COALESCING_JOB_SQL, [
    target.organizationId,
    target.contactId,
  ]);
  const row = rows[0];
  if (row === undefined) return undefined;
  return { id: row.id, adiadoPelaJanelaDeResposta: adiadoPelaJanelaDeResposta(row.payload) };
}


export function janelaDeRajada(debounceMs: number, now: number = Date.now()): Date | undefined {
  return debounceMs > 0 ? new Date(now + debounceMs) : undefined;
}


export const TETO_DEBOUNCE_MS = 60_000;


export function debounceEfetivo(
  configured: number | null | undefined,
  installationDefault: number,
): number {
  if (configured === null || configured === undefined) return installationDefault;
  return Math.min(Math.max(0, configured), TETO_DEBOUNCE_MS);
}


export async function decidirRajada(
  pool: pg.Pool,
  target: { organizationId: string; contactId: string },
  debounceMs: number,
  now: number = Date.now(),
  replyWindowOpen?: () => Promise<boolean>,
): Promise<DecisaoDeRajada> {
  if (debounceMs > 0) {
    const candidateItem = await buscarJobParaCoalescer(pool, target);
    if (candidateItem !== undefined) {
      if (
        candidateItem.adiadoPelaJanelaDeResposta &&
        replyWindowOpen !== undefined &&
        (await replyWindowOpen())
      ) {
        return {
          tipo: 'enfileirar',
          runAfter: janelaDeRajada(debounceMs, now),
          caronaRecusadaEm: candidateItem.id,
        };
      }
      return { tipo: 'coalescido', jobId: candidateItem.id };
    }
  }
  return { tipo: 'enfileirar', runAfter: janelaDeRajada(debounceMs, now) };
}
