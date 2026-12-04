
import type { Logger } from '../obs/logger';


export const NOTICE_DELAY_MS = 900;


export const MS_PER_CHARACTER = 22;

/** Piso do throttle anti-ban do canal (CLAUDE.md). Abaixo dele o atraso não significa nada. */
export const MIN_DELAY_MS = 1200;


export const MAX_DELAY_MS = 7500;


export interface HumanDelaySettings {
  atrasoNotarMs?: number;
  msPorCaractere?: number;
  atrasoMinimoMs?: number;
  atrasoMaximoMs?: number;
}


export function effectiveHumanDelay(knobs: HumanDelaySettings | undefined): Required<HumanDelaySettings> {
  return {
    atrasoNotarMs: knobs?.atrasoNotarMs ?? NOTICE_DELAY_MS,
    msPorCaractere: knobs?.msPorCaractere ?? MS_PER_CHARACTER,
    atrasoMinimoMs: knobs?.atrasoMinimoMs ?? MIN_DELAY_MS,
    atrasoMaximoMs: knobs?.atrasoMaximoMs ?? MAX_DELAY_MS,
  };
}


export function calculateHumanDelay(text: string, knobs?: HumanDelaySettings): number {
  const ef = effectiveHumanDelay(knobs);
  const lengthLocal = (text ?? '').trim().length;
  const raw = ef.atrasoNotarMs + ef.msPorCaractere * lengthLocal;
  return Math.min(ef.atrasoMaximoMs, Math.max(ef.atrasoMinimoMs, raw));
}

export interface HumanWaitArgs {

  texto: string;

  processamentoMs?: number;
  sleep: (ms: number) => Promise<void>;
  log: Logger;

  knobs?: HumanDelaySettings;

  sinalizarDigitando?: () => Promise<void>;
}


export async function waitLikeHuman(args: HumanWaitArgs): Promise<number> {
  const spent = args.processamentoMs ?? 0;
  const ms = Math.max(
    0,
    calculateHumanDelay(args.texto, args.knobs) - (Number.isFinite(spent) ? Math.max(0, spent) : 0),
  );


  if (ms === 0) return 0;

  if (args.sinalizarDigitando !== undefined) {
    try {
      await args.sinalizarDigitando();
    } catch (err) {


      args.log.warn('não consegui sinalizar "digitando" (segue o envio)', {
        error: err instanceof Error ? err.name : 'unknown',
      });
    }
  }

  await args.sleep(ms);
  return ms;
}


export function startTyping(signalTyping: () => Promise<void>, log: Logger): void {
  void signalTyping().catch((err: unknown) => {
    log.warn('não consegui sinalizar "digitando" (segue o turno)', {
      error: err instanceof Error ? err.name : 'unknown',
    });
  });
}


export const TYPING_REFRESH_MS = 10_000;


export const TYPING_CAP_MS = 120_000;

export interface KeepTypingOptions {
  renovarMs?: number;
  tetoMs?: number;

  agora?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}


export function keepTyping(
  signalTypingLocal: () => Promise<void>,
  log: Logger,
  opts: KeepTypingOptions = {},
): () => void {
  const renewMs = opts.renovarMs ?? TYPING_REFRESH_MS;
  const capMs = opts.tetoMs ?? TYPING_CAP_MS;
  const nowLocal = opts.agora ?? ((): number => Date.now());
  const schedule = opts.setInterval ?? ((fn: () => void, ms: number): unknown => setInterval(fn, ms));
  const cancel = opts.clearInterval ?? ((h: unknown): void => clearInterval(h as NodeJS.Timeout));

  let notified = false;
  const signal = (): void => {
    void signalTypingLocal().catch((err: unknown) => {
      if (notified) return;
      notified = true;
      log.warn('não consegui sinalizar "digitando" (segue o turno)', {
        error: err instanceof Error ? err.name : 'unknown',
      });
    });
  };

  const start = nowLocal();
  let stopped = false;
  signal();
  const handle = schedule(() => {
    if (stopped) return;
    if (nowLocal() - start >= capMs) {
      stop();
      return;
    }
    signal();
  }, renewMs);

  (handle as { unref?: () => void } | null)?.unref?.();

  function stop(): void {
    if (stopped) return;
    stopped = true;
    cancel(handle);
  }
  return stop;
}
