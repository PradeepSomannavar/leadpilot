import { partsInTimeZone, instantFor } from "./time-zone";


const DAYS_IN_WEEK = 7;

export interface SeedWeek {
  de: Date;
  ate: Date;
}

export function seedWeek(now: Date, timezone: string): SeedWeek {
  const today = partsInTimeZone(now, timezone);
  const sunday = new Date(Date.UTC(today.ano, today.mes - 1, today.dia));
  sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay());

  const next = new Date(sunday);
  next.setUTCDate(next.getUTCDate() + DAYS_IN_WEEK);

  const localMidnight = (d: Date) =>
    instantFor(
      { ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate(), hora: 0 },
      timezone,
    );

  return { de: localMidnight(sunday), ate: localMidnight(next) };
}

export function todayInTimeZone(now: Date, timezone: string): string {
  const p = partsInTimeZone(now, timezone);
  const dd = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${dd(p.mes)}-${dd(p.dia)}`;
}

export function localDayAnchor(day: string): Date {
  const [year, month, d] = day.split("-").map(Number);
  return new Date(year!, month! - 1, d!, 12, 0, 0, 0);
}
