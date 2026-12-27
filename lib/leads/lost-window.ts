


export const MIN_REOPEN_DAYS = 1;


export const MAX_REOPEN_DAYS = 3650;


export const DEFAULT_REOPEN_DAYS = 30;

const MILLISECONDS_BY_DAY = 24 * 60 * 60 * 1000;


export function daysToReopenLostDeal(
  settings: Record<string, unknown> | null | undefined,
): number | null {
  const raw = settings?.reabrir_perdido_dias;
  if (typeof raw !== "number" || !Number.isInteger(raw)) return null;
  if (raw < MIN_REOPEN_DAYS || raw > MAX_REOPEN_DAYS) return null;
  return raw;
}


export function lostWithinWindow(
  closedIn: string | null | undefined,
  days: number,
  now: Date = new Date(),
): boolean {
  if (!closedIn) return false;
  const when = Date.parse(closedIn);
  if (Number.isNaN(when)) return false;
  return when >= now.getTime() - days * MILLISECONDS_BY_DAY;
}
