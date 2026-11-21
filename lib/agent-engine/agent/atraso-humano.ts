/** O TEMPO QUE UMA PESSOA LEVA PARA RESPONDER — e por que ele é feature. */
import type { Logger } from '../obs/logger';

/**
 * Ver o cabeçalho: a parcela que não depende do tamanho do texto.
 * É o DEFAULT — quem configura por conexão (channel_knobs 0499) recebe outro.
 */
export const ATRASO_NOTAR_MS = 900;

/** ≈45 caracteres/s — rápido de propósito; ver o cabeçalho. */
export const MS_POR_CARACTERE = 22;

/** Piso do throttle anti-ban do canal (CLAUDE.md). Abaixo dele o atraso não significa nada. */
export const ATRASO_MINIMO_MS = 1200;

/** Acima disto o silêncio lê como queda, não como digitação. */
export const ATRASO_MAXIMO_MS = 7500;

/** Os quatro números do atraso humano — o default é o do código de antes. */
export interface AtrasoHumanoKnobs {
  atrasoNotarMs?: number;
  msPorCaractere?: number;
  atrasoMinimoMs?: number;
  atrasoMaximoMs?: number;
}

/** Os quatro números com o default do módulo preenchido (NULL/ausente = valor de antes). */
export function atrasoHumanoEfetivo(knobs: AtrasoHumanoKnobs | undefined): Required<AtrasoHumanoKnobs> {
  return {
    atrasoNotarMs: knobs?.atrasoNotarMs ?? ATRASO_NOTAR_MS,
    msPorCaractere: knobs?.msPorCaractere ?? MS_POR_CARACTERE,
    atrasoMinimoMs: knobs?.atrasoMinimoMs ?? ATRASO_MINIMO_MS,
    atrasoMaximoMs: knobs?.atrasoMaximoMs ?? ATRASO_MAXIMO_MS,
  };
}

/**
 * Quanto esperar antes de mandar `texto`, em ms. Pura — é o que a torna
 * testável sem relógio e sem canal. `knobs` opcional:
 */
export function calcularAtrasoHumano(texto: string, knobs?: AtrasoHumanoKnobs): number {
  const ef = atrasoHumanoEfetivo(knobs);
  const comprimento = (texto ?? '').trim().length;
  const bruto = ef.atrasoNotarMs + ef.msPorCaractere * comprimento;
  return Math.min(ef.atrasoMaximoMs, Math.max(ef.atrasoMinimoMs, bruto));
}

export interface EsperaHumanaArgs {
  /** O corpo que vai sair — é o tamanho DELE que dita a espera. */
  texto: string;
  /** Tempo já gasto neste turno. Não desconta o throttle ENTRE envios. */
  processamentoMs?: number;
  sleep: (ms: number) => Promise<void>;
  log: Logger;
  /**
   * Os quatro números do atraso por conexão (channel_knobs 0499). Omitir =
   * comportamento histórico (defaults de atraso-humano.ts).
   */
  knobs?: AtrasoHumanoKnobs;
  /**
   * Acende o "digitando…" no aparelho do cliente. OPCIONAL: canal que não sabe
   * sinalizar presença simplesmente espera, e o ganho principal (não responder …
   */
  sinalizarDigitando?: () => Promise<void>;
}

/** Acende o "digitando…" e espera. Devolve os ms esperados. */
export async function esperarComoHumano(args: EsperaHumanaArgs): Promise<number> {
  const gasto = args.processamentoMs ?? 0;
  const ms = Math.max(
    0,
    calcularAtrasoHumano(args.texto, args.knobs) - (Number.isFinite(gasto) ? Math.max(0, gasto) : 0),
  );

  // O cliente já esperou o alvo: não acrescentar presença decorativa nem sleep.
  if (ms === 0) return 0;

  if (args.sinalizarDigitando !== undefined) {
    try {
      await args.sinalizarDigitando();
    } catch (err) {
      // Sem corpo de erro e sem texto da mensagem: `lib/logger.ts` proíbe
      // conteúdo de conversa no log, e a resposta do canal pode carregá-lo.
      args.log.warn('não consegui sinalizar "digitando" (segue o envio)', {
        error: err instanceof Error ? err.name : 'unknown',
      });
    }
  }

  await args.sleep(ms);
  return ms;
}

/**
 * Acende o "digitando…" SEM esperar a resposta do canal — para o início do turno,
 * antes da chamada ao modelo.
 */
export function acenderDigitando(sinalizarDigitando: () => Promise<void>, log: Logger): void {
  void sinalizarDigitando().catch((err: unknown) => {
    log.warn('não consegui sinalizar "digitando" (segue o turno)', {
      error: err instanceof Error ? err.name : 'unknown',
    });
  });
}

/** De quanto em quanto tempo o "digitando…" é renovado enquanto o turno trabalha. */
export const DIGITANDO_RENOVAR_MS = 10_000;

/** Teto da renovação. Um turno que passou disto travou em algum lugar; */
export const DIGITANDO_TETO_MS = 120_000;

export interface ManterDigitandoOpts {
  renovarMs?: number;
  tetoMs?: number;
  /** Relógio e timers injetáveis — o que torna a função testável sem esperar de verdade. */
  agora?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

/**
 * Acende o "digitando…" AGORA e o renova até alguém chamar o `parar` devolvido
 * (ou até o teto).
 */
export function manterDigitando(
  sinalizarDigitando: () => Promise<void>,
  log: Logger,
  opts: ManterDigitandoOpts = {},
): () => void {
  const renovarMs = opts.renovarMs ?? DIGITANDO_RENOVAR_MS;
  const tetoMs = opts.tetoMs ?? DIGITANDO_TETO_MS;
  const agora = opts.agora ?? ((): number => Date.now());
  const agendar = opts.setInterval ?? ((fn: () => void, ms: number): unknown => setInterval(fn, ms));
  const cancelar = opts.clearInterval ?? ((h: unknown): void => clearInterval(h as NodeJS.Timeout));

  let avisou = false;
  const sinalizar = (): void => {
    void sinalizarDigitando().catch((err: unknown) => {
      if (avisou) return;
      avisou = true;
      log.warn('não consegui sinalizar "digitando" (segue o turno)', {
        error: err instanceof Error ? err.name : 'unknown',
      });
    });
  };

  const inicio = agora();
  let parado = false;
  sinalizar();
  const handle = agendar(() => {
    if (parado) return;
    if (agora() - inicio >= tetoMs) {
      parar();
      return;
    }
    sinalizar();
  }, renovarMs);
  // O timer não segura o processo do worker vivo num desligamento.
  (handle as { unref?: () => void } | null)?.unref?.();

  function parar(): void {
    if (parado) return;
    parado = true;
    cancelar(handle);
  }
  return parar;
}
