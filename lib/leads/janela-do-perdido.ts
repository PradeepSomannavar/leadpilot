


export const DIAS_MINIMO_PARA_REABRIR = 1;


export const DIAS_MAXIMO_PARA_REABRIR = 3650;


export const DIAS_PADRAO_PARA_REABRIR = 30;

const MILLISECONDS_BY_DAY = 24 * 60 * 60 * 1000;


export function diasParaReabrirPerdido(
  settings: Record<string, unknown> | null | undefined,
): number | null {
  const raw = settings?.reabrir_perdido_dias;
  if (typeof raw !== "number" || !Number.isInteger(raw)) return null;
  if (raw < DIAS_MINIMO_PARA_REABRIR || raw > DIAS_MAXIMO_PARA_REABRIR) return null;
  return raw;
}


export function perdidoDentroDaJanela(
  closedIn: string | null | undefined,
  days: number,
  now: Date = new Date(),
): boolean {
  if (!closedIn) return false;
  const when = Date.parse(closedIn);
  if (Number.isNaN(when)) return false;
  return when >= now.getTime() - days * MILLISECONDS_BY_DAY;
}
