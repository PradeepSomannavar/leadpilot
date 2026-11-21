/**
 * O laço que consome a fila. Mora aqui, e não inline no `main.ts`, por um motivo
 * de prova:
 */
import type { Logger } from '../obs/logger';
import { proximoIntervaloOcioso } from './recuo';
import type { SonecaDaFila } from './soneca';

export interface IntervalosDaFila {
  /** Piso da espera ociosa — `QUEUE_POLL_INTERVAL_MS`. */
  ociosoMs: number;
  /** "Havia trabalho e eu não peguei" — `QUEUE_CLAIM_RETRY_INTERVAL_MS`. */
  retryMs: number;
  /**
   * Teto do recuo exponencial com a fila vazia — `QUEUE_IDLE_MAX_INTERVAL_MS`.
   * AUSENTE = recuo DESLIGADO:
   */
  ociosoMaxMs?: number | undefined;
}

/** Quanto dormir, dado o que o relógio da fila respondeu. */
export function intervaloDeEspera(
  faltaMs: number | null,
  intervalos: IntervalosDaFila,
  rodadasOciosas = 0,
): number {
  if (faltaMs === null) {
    // O recuo é a função PURA de `./recuo.ts` (#3878): dobra por rodada ociosa,
    // nunca passa do teto e volta ao piso na primeira rodada com trabalho (quem …
    return proximoIntervaloOcioso({
      passadasVazias: rodadasOciosas,
      baseMs: intervalos.ociosoMs,
      tetoMs: intervalos.ociosoMaxMs,
    });
  }
  if (faltaMs <= 0) return intervalos.retryMs;
  return Math.min(faltaMs, intervalos.ociosoMs);
}

export interface DepsDoLoopDaFila<J> {
  /** Milissegundos até o próximo job claimável, ou `null` se a fila está vazia. */
  relogio: () => Promise<number | null>;
  claimar: () => Promise<J[]>;
  /** Despacha os jobs claimados (o `runJob` do worker). Não é aguardado. */
  aoClaimar: (jobs: J[]) => void;
  /**
   * Espera abortável E interrompível: sai no desligamento (rejeita) e também
   * quando chega trabalho novo (`acordar`). Ver `./soneca.ts`.
   */
  soneca: SonecaDaFila;
  deveParar: () => boolean;
  intervalos: IntervalosDaFila;
  log: Logger;
}

/**
 * Roda até `deveParar()`. Resolve — nunca rejeita — porque o `shutdown` do worker
 * faz `await` nele antes de drenar os jobs em voo:
 */
export async function rodarLoopDaFila<J>(deps: DepsDoLoopDaFila<J>): Promise<void> {
  // O relógio só é consultado quando a rodada anterior voltou vazia. Sob carga o
  // laço claima em sequência, no ritmo de hoje, sem pagar o statement extra.
  let ultimaTrouxe = true;
  // Quantas rodadas SEGUIDAS o relógio respondeu "fila vazia". É o expoente do
  // recuo: 0 = primeira espera ociosa (piso), 1 = o dobro, ... até o teto.
  let rodadasOciosa = 0;

  while (!deps.deveParar()) {
    // A geração do wake no TOPO da volta: é a régua contra a qual a hora de
    // dormir vai ser comparada.
    const geracaoNoInicio = deps.soneca.geracao();
    let faltaMs: number | null = 0;
    if (!ultimaTrouxe) {
      try {
        faltaMs = await deps.relogio();
      } catch (err) {
        // Falha ABERTA de propósito: banco instável não pode virar "não há
        // trabalho".
        deps.log.error('queue clock unavailable — claim continues at the short pace', {
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
        faltaMs = 0;
      }
    }

    let claimados: J[] = [];
    // (c) A checagem de parada DEPOIS do await do relógio (#2823):
    if (deps.deveParar()) break;
    if (faltaMs !== null && faltaMs <= 0) {
      try {
        claimados = await deps.claimar();
      } catch (err) {
        deps.log.error('claim falhou', {
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
      }
    }

    deps.aoClaimar(claimados);
    ultimaTrouxe = claimados.length > 0;

    if (claimados.length === 0 || deps.deveParar()) {
      // Trabalho que chegou ENQUANTO esta volta rodava: o `acordar` já disparou,
      // mas não havia soneca para cortar.
      if (deps.soneca.geracao() !== geracaoNoInicio) continue;
      const espera = intervaloDeEspera(faltaMs, deps.intervalos, rodadasOciosa);
      // O contador avança DEPOIS de calcular a espera desta rodada: a primeira
      // volta com a fila vazia dorme o piso, não o piso dobrado.
      rodadasOciosa = faltaMs === null ? rodadasOciosa + 1 : 0;
      try {
        await deps.soneca.dormir(espera);
      } catch {
        // Sinal de desligamento abortou a espera: sair é o comportamento certo,
        // e o `deveParar()` do topo confirmaria na volta de qualquer forma.
        break;
      }
    }
  }
}
