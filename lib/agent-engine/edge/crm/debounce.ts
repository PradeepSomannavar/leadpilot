
import type pg from 'pg';

import { deferredByReplyWindow } from '../../pacing/adiados-da-janela';


const COALESCING_JOB_SQL = `select id, payload from job_queue
 where organization_id = $1 and contact_id = $2
   and kind = 'inbound_turn' and status = 'pending' and run_after > now()
   and not (payload ? 'held_run_after')
 limit 1`;


export type BurstDecision =
  | { tipo: 'coalescido'; jobId: string }
  | {
      tipo: 'enfileirar';
      runAfter: Date | undefined;

      caronaRecusadaEm?: string;
    };


export interface CoalescingCandidate {
  id: string;

  adiadoPelaJanelaDeResposta: boolean;
}

export async function findJobToCoalesce(
  pool: pg.Pool,
  target: { organizationId: string; contactId: string },
): Promise<CoalescingCandidate | undefined> {
  const { rows } = await pool.query<{ id: string; payload: unknown }>(COALESCING_JOB_SQL, [
    target.organizationId,
    target.contactId,
  ]);
  const row = rows[0];
  if (row === undefined) return undefined;
  return { id: row.id, adiadoPelaJanelaDeResposta: deferredByReplyWindow(row.payload) };
}


export function burstWindow(debounceMs: number, now: number = Date.now()): Date | undefined {
  return debounceMs > 0 ? new Date(now + debounceMs) : undefined;
}


export const DEBOUNCE_CAP_MS = 60_000;


export function effectiveDebounce(
  configured: number | null | undefined,
  installationDefault: number,
): number {
  if (configured === null || configured === undefined) return installationDefault;
  return Math.min(Math.max(0, configured), DEBOUNCE_CAP_MS);
}


export async function decideBurst(
  pool: pg.Pool,
  target: { organizationId: string; contactId: string },
  debounceMs: number,
  now: number = Date.now(),
  replyWindowOpen?: () => Promise<boolean>,
): Promise<BurstDecision> {
  if (debounceMs > 0) {
    const candidateItem = await findJobToCoalesce(pool, target);
    if (candidateItem !== undefined) {
      if (
        candidateItem.adiadoPelaJanelaDeResposta &&
        replyWindowOpen !== undefined &&
        (await replyWindowOpen())
      ) {
        return {
          tipo: 'enfileirar',
          runAfter: burstWindow(debounceMs, now),
          caronaRecusadaEm: candidateItem.id,
        };
      }
      return { tipo: 'coalescido', jobId: candidateItem.id };
    }
  }
  return { tipo: 'enfileirar', runAfter: burstWindow(debounceMs, now) };
}
