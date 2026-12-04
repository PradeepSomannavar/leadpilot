

export const UNIDADES_DE_LIMIAR = ["minutes", "hours", "days"] as const;
export type UnidadeDeLimiar = (typeof UNIDADES_DE_LIMIAR)[number];


export const MIN_THRESHOLD_MINUTES = 60;

export const MAX_THRESHOLD_MINUTES = 90 * 24 * 60;

export const DEFAULT_THRESHOLD_MINUTES = 24 * 60;

const MINUTES_BY: Record<UnidadeDeLimiar, number> = {
  minutes: 1,
  hours: 60,
  days: 24 * 60,
};

export function minutosDoLimiar(value: number, unit: UnidadeDeLimiar): number {
  if (!Number.isFinite(value) || value <= 0) return Number.NaN;
  return Math.round(value * MINUTES_BY[unit]);
}


export function limiarDaTela(minutes: number): { valor: number; unidade: UnidadeDeLimiar } {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return { valor: 1, unidade: "days" };
  }
  if (minutes % MINUTES_BY.days === 0) {
    return { valor: minutes / MINUTES_BY.days, unidade: "days" };
  }
  if (minutes % MINUTES_BY.hours === 0) {
    return { valor: minutes / MINUTES_BY.hours, unidade: "hours" };
  }
  return { valor: minutes, unidade: "minutes" };
}

export function limiarValido(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= MIN_THRESHOLD_MINUTES && minutes <= MAX_THRESHOLD_MINUTES;
}


export function gapQualificaRetorno(
  previous: Date | null,
  now: Date,
  thresholdMinutes: number,
): boolean {
  if (previous === null) return false;
  if (!limiarValido(thresholdMinutes)) return false;
  const gapMs = now.getTime() - previous.getTime();
  if (!Number.isFinite(gapMs) || gapMs < 0) return false;
  return gapMs >= thresholdMinutes * 60_000;
}


export function segmentoCasa(segments: string[], tags: string[]): boolean {
  if (segments.length === 0) return true;
  const set = new Set(tags);
  return segments.some((s) => set.has(s));
}
