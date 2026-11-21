/**
 * Coalescência de rajada inbound — a janela que junta as mensagens de UM contato
 * em UM turno.
 */
import type pg from 'pg';

import { adiadoPelaJanelaDeResposta } from '../../pacing/adiados-da-janela';

/**
 * Job pendente do contato cuja janela ainda não venceu — a carona desta
 * mensagem.
 */
const SQL_JOB_PARA_COALESCER = `select id, payload from job_queue
 where organization_id = $1 and contact_id = $2
   and kind = 'inbound_turn' and status = 'pending' and run_after > now()
   and not (payload ? 'held_run_after')
 limit 1`;

/** O que fazer com a mensagem que acabou de chegar. */
export type DecisaoDeRajada =
  | { tipo: 'coalescido'; jobId: string }
  | {
      tipo: 'enfileirar';
      runAfter: Date | undefined;
      /**
       * Job que ERA o candidato natural à carona mas está adiado pela JANELA DE
       * RESPOSTA que já ABRIU (#3383):
       */
      caronaRecusadaEm?: string;
    };

/** Job pendente do contato que pode receber a mensagem de carona. */
export interface CandidatoDeCarona {
  id: string;
  /** `true` quando o job espera a ABERTURA da janela de resposta (rastro do #3383). */
  adiadoPelaJanelaDeResposta: boolean;
}

export async function buscarJobParaCoalescer(
  pool: pg.Pool,
  alvo: { organizationId: string; contactId: string },
): Promise<CandidatoDeCarona | undefined> {
  const { rows } = await pool.query<{ id: string; payload: unknown }>(SQL_JOB_PARA_COALESCER, [
    alvo.organizationId,
    alvo.contactId,
  ]);
  const row = rows[0];
  if (row === undefined) return undefined;
  return { id: row.id, adiadoPelaJanelaDeResposta: adiadoPelaJanelaDeResposta(row.payload) };
}

/**
 * Janela da rajada aberta por esta mensagem: `undefined` quando não há debounce
 * (o job nasce claimável agora).
 */
export function janelaDeRajada(debounceMs: number, agora: number = Date.now()): Date | undefined {
  return debounceMs > 0 ? new Date(agora + debounceMs) : undefined;
}

/**
 * Teto da janela de rajada configurável por agente (#1856): não deixar ninguém
 * travar o atendimento sem querer. Vale também como default de tela/UX.
 */
export const TETO_DEBOUNCE_MS = 60_000;

/** Janela de rajada EFETIVA de um agente. */
export function debounceEfetivo(
  configurado: number | null | undefined,
  padraoInstalacao: number,
): number {
  if (configurado === null || configurado === undefined) return padraoInstalacao;
  return Math.min(Math.max(0, configurado), TETO_DEBOUNCE_MS);
}

/** Decide entre carona em job existente e janela nova. */
export async function decidirRajada(
  pool: pg.Pool,
  alvo: { organizationId: string; contactId: string },
  debounceMs: number,
  agora: number = Date.now(),
  janelaDeRespostaAberta?: () => Promise<boolean>,
): Promise<DecisaoDeRajada> {
  if (debounceMs > 0) {
    const candidato = await buscarJobParaCoalescer(pool, alvo);
    if (candidato !== undefined) {
      if (
        candidato.adiadoPelaJanelaDeResposta &&
        janelaDeRespostaAberta !== undefined &&
        (await janelaDeRespostaAberta())
      ) {
        return {
          tipo: 'enfileirar',
          runAfter: janelaDeRajada(debounceMs, agora),
          caronaRecusadaEm: candidato.id,
        };
      }
      return { tipo: 'coalescido', jobId: candidato.id };
    }
  }
  return { tipo: 'enfileirar', runAfter: janelaDeRajada(debounceMs, agora) };
}
