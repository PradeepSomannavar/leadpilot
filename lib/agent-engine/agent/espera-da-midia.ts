/** A ESPERA PELA MÍDIA QUE CHEGOU **DURANTE** O TURNO (#3836). */
import type pg from 'pg';

import { TETO_DA_ESPERA_DA_DERIVACAO_MS } from '@/lib/messaging/media/derivable';
import { acordarLacoDeEventLog } from '@/lib/event-log/sinal-de-trabalho';

import { midiaDerivavelPendente } from '../edge/crm/midia-derivavel';
import type { Logger } from '../obs/logger';

/**
 * De quanto em quanto o turno reconsulta. Mais curto que o recuo do laço do
 * `event_log` (que reenfileira o evento a cada 4s) porque aqui quem paga é a …
 */
export const INTERVALO_DA_ESPERA_MS = 1_500;

/** Como a espera terminou — nomeado, para o log e para quem chamou. */
export type DesfechoDaEsperaDaMidia =
  /** Nada derivável pendente: caminho comum, nenhuma espera. */
  | 'sem_midia_pendente'
  /** Esperou e a mídia virou texto antes do teto. */
  | 'derivacao_concluida'
  /** Estourou o teto: o turno segue SEM o texto, e o log diz que foi isso. */
  | 'teto_da_espera';

export interface ResultadoDaEsperaDaMidia {
  desfecho: DesfechoDaEsperaDaMidia;
  /** Tipo da mídia que segurou a espera (`audio`, `image`, …) — `null` sem mídia. */
  tipo: string | null;
  esperou_ms: number;
  /** Quantas vezes a conversa foi reconsultada. */
  recheques: number;
}

export interface EsperaDaMidiaInput {
  organizationId: string;
  conversationId: string;
  /**
   * Prazo ABSOLUTO (epoch ms) do turno inteiro — a espera nunca passa dele.
   * Quem chama calcula uma vez, no começo do turno, e reusa em toda leitura.
   */
  prazoMs: number;
  log: Logger;
  /** Intervalo entre reconsultas (default `INTERVALO_DA_ESPERA_MS`). */
  intervaloMs?: number;
  /** Relógio injetável — testes que medem o teto sem esperar o relógio. */
  agoraMs?: () => number;
  /** `deps.sleep` do turno: o teste de turno inteiro não paga a espera real. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Espera (dentro do prazo) a mídia derivável da conversa terminar de virar
 * texto. Nunca lança por causa da espera:
 */
export async function esperarMidiaDerivavel(
  pool: pg.Pool,
  input: EsperaDaMidiaInput,
): Promise<ResultadoDaEsperaDaMidia> {
  const agora = input.agoraMs ?? Date.now;
  const dormir =
    input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const intervalo = input.intervaloMs ?? INTERVALO_DA_ESPERA_MS;
  const inicio = agora();
  const prazo = Math.min(input.prazoMs, inicio + TETO_DA_ESPERA_DA_DERIVACAO_MS);
  // Rede de segurança contra relógio parado/para trás (teste com clock fixo):
  // a espera é limitada por TEMPO **e** por número de reconsultas.
  const limiteDeRecheques = Math.ceil(TETO_DA_ESPERA_DA_DERIVACAO_MS / intervalo) + 1;

  let tipo: string | null = null;
  let recheques = 0;

  for (;;) {
    const pendente = await midiaDerivavelPendente(pool, {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
    });
    if (pendente === null) {
      if (tipo !== null) {
        input.log.info('turno: mídia derivável terminou durante a espera — prompt montado com o texto', {
          tipo,
          esperou_ms: agora() - inicio,
          recheques,
        });
      }
      return {
        desfecho: tipo === null ? 'sem_midia_pendente' : 'derivacao_concluida',
        tipo,
        esperou_ms: agora() - inicio,
        recheques,
      };
    }
    tipo = pendente.type;
    const idadeMs = agora() - new Date(pendente.quando).getTime();

    // Mídia que já passou do teto desde a âncora (a chegada, ou o pedido da
    // leitura reaberta): a derivação dela está travada, e não é este turno que a destrava.
    if (idadeMs >= TETO_DA_ESPERA_DA_DERIVACAO_MS) {
      input.log.warn('turno: mídia derivável além do teto da espera desde a âncora — seguindo sem o texto', {
        tipo,
        idade_ms: idadeMs,
        teto_ms: TETO_DA_ESPERA_DA_DERIVACAO_MS,
        desfecho: 'teto_da_espera',
      });
      return { desfecho: 'teto_da_espera', tipo, esperou_ms: agora() - inicio, recheques };
    }

    const restante = prazo - agora();
    if (restante <= 0 || recheques >= limiteDeRecheques) {
      input.log.warn('turno: mídia derivável não derivou dentro do teto da espera — seguindo sem o texto', {
        tipo,
        idade_ms: idadeMs,
        esperou_ms: agora() - inicio,
        recheques,
        desfecho: 'teto_da_espera',
      });
      return { desfecho: 'teto_da_espera', tipo, esperou_ms: agora() - inicio, recheques };
    }

    recheques += 1;
    input.log.info('turno: mídia derivável em processamento — esperando antes de montar o prompt', {
      tipo,
      idade_ms: idadeMs,
      recheques,
      restante_ms: restante,
    });
    // ACORDA o laço do `event_log`, que é quem pede e executa a derivação e sobe
    // no MESMO processo (`workers/agent-worker/main.ts`).
    acordarLacoDeEventLog();
    await dormir(Math.min(intervalo, restante));
  }
}
