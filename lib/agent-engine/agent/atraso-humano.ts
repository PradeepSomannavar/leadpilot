
import type { Logger } from '../obs/logger';


export const ATRASO_NOTAR_MS = 900;


export const MS_POR_CARACTERE = 22;

/** Piso do throttle anti-ban do canal (CLAUDE.md). Abaixo dele o atraso não significa nada. */
export const ATRASO_MINIMO_MS = 1200;


export const ATRASO_MAXIMO_MS = 7500;


export interface AtrasoHumanoKnobs {
  atrasoNotarMs?: number;
  msPorCaractere?: number;
  atrasoMinimoMs?: number;
  atrasoMaximoMs?: number;
}


export function atrasoHumanoEfetivo(knobs: AtrasoHumanoKnobs | undefined): Required<AtrasoHumanoKnobs> {
  return {
    atrasoNotarMs: knobs?.atrasoNotarMs ?? ATRASO_NOTAR_MS,
    msPorCaractere: knobs?.msPorCaractere ?? MS_POR_CARACTERE,
    atrasoMinimoMs: knobs?.atrasoMinimoMs ?? ATRASO_MINIMO_MS,
    atrasoMaximoMs: knobs?.atrasoMaximoMs ?? ATRASO_MAXIMO_MS,
  };
}


export function calcularAtrasoHumano(text: string, knobs?: AtrasoHumanoKnobs): number {
  const ef = atrasoHumanoEfetivo(knobs);
  const lengthLocal = (text ?? '').trim().length;
  const raw = ef.atrasoNotarMs + ef.msPorCaractere * lengthLocal;
  return Math.min(ef.atrasoMaximoMs, Math.max(ef.atrasoMinimoMs, raw));
}

export interface EsperaHumanaArgs {

  texto: string;

  processamentoMs?: number;
  sleep: (ms: number) => Promise<void>;
  log: Logger;

  knobs?: AtrasoHumanoKnobs;

  sinalizarDigitando?: () => Promise<void>;
}


export async function esperarComoHumano(args: EsperaHumanaArgs): Promise<number> {
  const spent = args.processamentoMs ?? 0;
  const ms = Math.max(
    0,
    calcularAtrasoHumano(args.texto, args.knobs) - (Number.isFinite(spent) ? Math.max(0, spent) : 0),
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


export function acenderDigitando(signalTyping: () => Promise<void>, log: Logger): void {
  void signalTyping().catch((err: unknown) => {
    log.warn('não consegui sinalizar "digitando" (segue o turno)', {
      error: err instanceof Error ? err.name : 'unknown',
    });
  });
}


export const DIGITANDO_RENOVAR_MS = 10_000;


export const DIGITANDO_TETO_MS = 120_000;

export interface ManterDigitandoOpts {
  renovarMs?: number;
  tetoMs?: number;

  agora?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}


export function manterDigitando(
  signalTypingLocal: () => Promise<void>,
  log: Logger,
  opts: ManterDigitandoOpts = {},
): () => void {
  const renewMs = opts.renovarMs ?? DIGITANDO_RENOVAR_MS;
  const capMs = opts.tetoMs ?? DIGITANDO_TETO_MS;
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
