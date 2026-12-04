


export const RETORNO_MIN_AHEAD_MS_PADRAO = 300_000; // 5 min


export const RETORNO_MAX_AHEAD_MS_PADRAO = 15_552_000_000; // 180 dias


export const RETORNO_STAGGER_WINDOW_MS_PADRAO = 60_000;

export interface JanelaDeRetorno {
  minAheadMs: number;
  maxAheadMs: number;
  staggerWindowMs: number;
}


function entirePositive(raw: string | undefined, defaultValue: number): number {
  if (raw === undefined) return defaultValue;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : defaultValue;
}

export function resolveJanelaDeRetorno(
  env: Record<string, string | undefined>,
): JanelaDeRetorno {
  return {
    minAheadMs: entirePositive(env.FOLLOWUP_MIN_AHEAD_MS, RETORNO_MIN_AHEAD_MS_PADRAO),
    maxAheadMs: entirePositive(env.FOLLOWUP_MAX_AHEAD_MS, RETORNO_MAX_AHEAD_MS_PADRAO),

    staggerWindowMs: (() => {
      const n = Number(env.CRON_STAGGER_WINDOW_MS);
      return Number.isInteger(n) && n >= 0 ? n : RETORNO_STAGGER_WINDOW_MS_PADRAO;
    })(),
  };
}
