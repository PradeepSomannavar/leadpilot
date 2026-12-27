/** LGPD SLA business-day calculator for the stored due_at deadline. */

import { HOLIDAYS_BR_ISO } from "./holidays-br";

const _defaultHolidays = new Set(HOLIDAYS_BR_ISO);

/**
 * Format a Date to YYYY-MM-DD (UTC-based, suitable for set lookup when
 * dates are constructed as UTC midnight + 1-day increments).
 */
function toISODateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns true when the given Date (treated as a UTC midnight point) is
 * a business day — not Saturday, not Sunday, not in the holidays set.
 */
function isBusinessDay(date: Date, holidays: Set<string>): boolean {
  const dow = date.getUTCDay(); // 0=Sun, 6=Sat
  if (dow === 0 || dow === 6) return false;
  return !holidays.has(toISODateStr(date));
}

/** Advance date by one calendar day (UTC). */
function addOneDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}



function civilDayOf(instant: Date): string {
  return toISODateStr(instant);
}


function utcFromCivilDay(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const dayCount = Number(m[3]);


  const ms = Date.UTC(year, month - 1, dayCount);
  const stored = new Date(ms);
  if (
    stored.getUTCFullYear() !== year ||
    stored.getUTCMonth() !== month - 1 ||
    stored.getUTCDate() !== dayCount
  ) {
    return null;
  }
  return Number.isFinite(ms) ? ms : null;
}


export function deadlineDay(dueAt: string | Date | null | undefined): string | null {
  if (dueAt === null || dueAt === undefined) return null;
  const instant = typeof dueAt === "string" ? Date.parse(dueAt) : dueAt.getTime();
  if (!Number.isFinite(instant)) return null;
  return civilDayOf(new Date(instant));
}


export function daysOverdue(dueAt: string | Date | null | undefined, now: Date): number {
  const deadline = deadlineDay(dueAt);
  if (deadline === null) return 0;
  const target = utcFromCivilDay(deadline);
  const today = utcFromCivilDay(civilDayOf(now));
  if (target === null || today === null) return 0;
  const days = Math.round((today - target) / 86_400_000);


  return days === 0 ? 0 : days;
}


export function daysUntilDeadline(dueAt: string | Date | null | undefined, now: Date): number {
  const days = daysOverdue(dueAt, now);
  return days === 0 ? 0 : -days;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;


export function deadlineEnd(dueAt: string | Date | null | undefined): Date | null {
  const deadline = deadlineDay(dueAt);
  if (deadline === null) return null;
  const start = utcFromCivilDay(deadline);
  if (start === null) return null;
  return new Date(start + DAY_MS);
}


export function windowCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() + (days - 1) * DAY_MS);
}


export function deadlineProgress(
  receivedAt: string | Date,
  dueAt: string | Date | null | undefined,
  now: Date,
): number {
  const end = deadlineEnd(dueAt);
  const start = new Date(receivedAt).getTime();
  if (end === null || !Number.isFinite(start)) return 0;
  const total = end.getTime() - start;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, (now.getTime() - start) / total));
}


export function hoursUntilDeadline(
  dueAt: string | Date | null | undefined,
  now: Date,
): number | null {
  const end = deadlineEnd(dueAt);
  if (end === null) return null;
  return (end.getTime() - now.getTime()) / HOUR_MS;
}


export function deadlineInBrazil(dueAt: string | Date | null | undefined): string | null {
  const day = deadlineDay(dueAt);
  if (day === null) return null;
  const [year, month, dayOfMonth] = day.split("-");
  return `${dayOfMonth}/${month}/${year}`;
}

/** Compute the due date for an LGPD SLA. */
export function computeDueAt(
  receivedAt: Date,
  businessDays: number,
  holidays: Set<string> = _defaultHolidays,
): Date {
  // Normalise to UTC midnight of the received day
  let cursor = new Date(
    Date.UTC(receivedAt.getUTCFullYear(), receivedAt.getUTCMonth(), receivedAt.getUTCDate()),
  );

  // If receivedAt itself is not a business day, advance to the first business day
  if (!isBusinessDay(cursor, holidays)) {
    cursor = addOneDay(cursor);
    while (!isBusinessDay(cursor, holidays)) {
      cursor = addOneDay(cursor);
    }
  }

  // Count N business days starting from (and including) the first business day
  let remaining = businessDays;
  while (remaining > 0) {
    cursor = addOneDay(cursor);
    if (isBusinessDay(cursor, holidays)) {
      remaining--;
    }
  }

  return cursor;
}
