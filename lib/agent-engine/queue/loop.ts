
import type { Logger } from '../obs/logger';
import { nextIdleInterval } from './backoff';
import type { QueueSleep } from './soneca';

export interface QueueIntervals {

  ociosoMs: number;

  retryMs: number;

  ociosoMaxMs?: number | undefined;
}


export function waitInterval(
  remainingMs: number | null,
  intervals: QueueIntervals,
  idleRounds = 0,
): number {
  if (remainingMs === null) {


    return nextIdleInterval({
      passadasVazias: idleRounds,
      baseMs: intervals.ociosoMs,
      tetoMs: intervals.ociosoMaxMs,
    });
  }
  if (remainingMs <= 0) return intervals.retryMs;
  return Math.min(remainingMs, intervals.ociosoMs);
}

export interface QueueLoopDeps<J> {

  relogio: () => Promise<number | null>;
  claimar: () => Promise<J[]>;

  aoClaimar: (jobs: J[]) => void;

  soneca: QueueSleep;
  deveParar: () => boolean;
  intervalos: QueueIntervals;
  log: Logger;
}


export async function runQueueLoop<J>(deps: QueueLoopDeps<J>): Promise<void> {


  let lastBrought = true;


  let idleRounds = 0;

  while (!deps.deveParar()) {


    const initialGeneration = deps.soneca.geracao();
    let remainingMs: number | null = 0;
    if (!lastBrought) {
      try {
        remainingMs = await deps.relogio();
      } catch (err) {


        deps.log.error('queue clock unavailable — claim continues at the short pace', {
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
        remainingMs = 0;
      }
    }

    let claimed: J[] = [];

    if (deps.deveParar()) break;
    if (remainingMs !== null && remainingMs <= 0) {
      try {
        claimed = await deps.claimar();
      } catch (err) {
        deps.log.error('claim falhou', {
          error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
      }
    }

    deps.aoClaimar(claimed);
    lastBrought = claimed.length > 0;

    if (claimed.length === 0 || deps.deveParar()) {


      if (deps.soneca.geracao() !== initialGeneration) continue;
      const wait = waitInterval(remainingMs, deps.intervalos, idleRounds);


      idleRounds = remainingMs === null ? idleRounds + 1 : 0;
      try {
        await deps.soneca.dormir(wait);
      } catch {


        break;
      }
    }
  }
}
