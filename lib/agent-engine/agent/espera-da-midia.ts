
import type pg from 'pg';

import { TETO_DA_ESPERA_DA_DERIVACAO_MS } from '@/lib/messaging/media/derivable';
import { acordarLacoDeEventLog } from '@/lib/event-log/sinal-de-trabalho';

import { midiaDerivavelPendente } from '../edge/crm/midia-derivavel';
import type { Logger } from '../obs/logger';


export const INTERVALO_DA_ESPERA_MS = 1_500;


export type DesfechoDaEsperaDaMidia =

  | 'sem_midia_pendente'
  /** Esperou e a mídia virou texto antes do teto. */
  | 'derivacao_concluida'
  /** Estourou o teto: o turno segue SEM o texto, e o log diz que foi isso. */
  | 'teto_da_espera';

export interface ResultadoDaEsperaDaMidia {
  desfecho: DesfechoDaEsperaDaMidia;

  tipo: string | null;
  esperou_ms: number;

  recheques: number;
}

export interface EsperaDaMidiaInput {
  organizationId: string;
  conversationId: string;

  prazoMs: number;
  log: Logger;

  intervaloMs?: number;

  agoraMs?: () => number;

  sleep?: (ms: number) => Promise<void>;
}


export async function esperarMidiaDerivavel(
  pool: pg.Pool,
  input: EsperaDaMidiaInput,
): Promise<ResultadoDaEsperaDaMidia> {
  const nowLocal = input.agoraMs ?? Date.now;
  const sleepLocal =
    input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const interval = input.intervaloMs ?? INTERVALO_DA_ESPERA_MS;
  const start = nowLocal();
  const deadline = Math.min(input.prazoMs, start + TETO_DA_ESPERA_DA_DERIVACAO_MS);
  // Rede de segurança contra relógio parado/para trás (teste com clock fixo):
  // a espera é limitada por TEMPO **e** por número de reconsultas.
  const limitOfRechecks = Math.ceil(TETO_DA_ESPERA_DA_DERIVACAO_MS / interval) + 1;

  let typeLocal: string | null = null;
  let rechecks = 0;

  for (;;) {
    const pending = await midiaDerivavelPendente(pool, {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
    });
    if (pending === null) {
      if (typeLocal !== null) {
        input.log.info('turno: mídia derivável terminou durante a espera — prompt montado com o texto', {
          tipo: typeLocal,
          esperou_ms: nowLocal() - start,
          recheques: rechecks,
        });
      }
      return {
        desfecho: typeLocal === null ? 'sem_midia_pendente' : 'derivacao_concluida',
        tipo: typeLocal,
        esperou_ms: nowLocal() - start,
        recheques: rechecks,
      };
    }
    typeLocal = pending.type;
    const ageMs = nowLocal() - new Date(pending.quando).getTime();



    if (ageMs >= TETO_DA_ESPERA_DA_DERIVACAO_MS) {
      input.log.warn('turno: mídia derivável além do teto da espera desde a âncora — seguindo sem o texto', {
        tipo: typeLocal,
        idade_ms: ageMs,
        teto_ms: TETO_DA_ESPERA_DA_DERIVACAO_MS,
        desfecho: 'teto_da_espera',
      });
      return { desfecho: 'teto_da_espera', tipo: typeLocal, esperou_ms: nowLocal() - start, recheques: rechecks };
    }

    const remaining = deadline - nowLocal();
    if (remaining <= 0 || rechecks >= limitOfRechecks) {
      input.log.warn('turno: mídia derivável não derivou dentro do teto da espera — seguindo sem o texto', {
        tipo: typeLocal,
        idade_ms: ageMs,
        esperou_ms: nowLocal() - start,
        recheques: rechecks,
        desfecho: 'teto_da_espera',
      });
      return { desfecho: 'teto_da_espera', tipo: typeLocal, esperou_ms: nowLocal() - start, recheques: rechecks };
    }

    rechecks += 1;
    input.log.info('turno: mídia derivável em processamento — esperando antes de montar o prompt', {
      tipo: typeLocal,
      idade_ms: ageMs,
      recheques: rechecks,
      restante_ms: remaining,
    });


    acordarLacoDeEventLog();
    await sleepLocal(Math.min(interval, remaining));
  }
}
