/** A janela aceitável de um retorno agendado — UMA definição, dois runtimes. */

/** Antecedência mínima: antes disso o retorno é "muito cedo" (FOLLOWUP_MIN_AHEAD_MS). */
export const RETORNO_MIN_AHEAD_MS_PADRAO = 300_000; // 5 min

/** Horizonte máximo: além disso o retorno é "muito distante" (FOLLOWUP_MAX_AHEAD_MS). */
export const RETORNO_MAX_AHEAD_MS_PADRAO = 15_552_000_000; // 180 dias

/** Janela do stagger determinístico anti-rajada, herdada do cron (CRON_STAGGER_WINDOW_MS). */
export const RETORNO_STAGGER_WINDOW_MS_PADRAO = 60_000;

export interface JanelaDeRetorno {
  minAheadMs: number;
  maxAheadMs: number;
  staggerWindowMs: number;
}

/** Lê um inteiro positivo do ambiente, caindo no padrão quando ausente ou lixo. */
function inteiroPositivo(bruto: string | undefined, padrao: number): number {
  if (bruto === undefined) return padrao;
  const n = Number(bruto);
  return Number.isInteger(n) && n > 0 ? n : padrao;
}

export function resolveJanelaDeRetorno(
  env: Record<string, string | undefined>,
): JanelaDeRetorno {
  return {
    minAheadMs: inteiroPositivo(env.FOLLOWUP_MIN_AHEAD_MS, RETORNO_MIN_AHEAD_MS_PADRAO),
    maxAheadMs: inteiroPositivo(env.FOLLOWUP_MAX_AHEAD_MS, RETORNO_MAX_AHEAD_MS_PADRAO),
    // min 0 é válido no stagger (desliga o espalhamento), então o parse é próprio.
    staggerWindowMs: (() => {
      const n = Number(env.CRON_STAGGER_WINDOW_MS);
      return Number.isInteger(n) && n >= 0 ? n : RETORNO_STAGGER_WINDOW_MS_PADRAO;
    })(),
  };
}
