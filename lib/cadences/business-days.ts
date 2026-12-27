
import { HOLIDAYS_BR_ISO } from "../lgpd/holidays-br";
import { instantFor, partsInTimeZone } from "@/lib/calendar/time-zone";

const HOLIDAYS = new Set(HOLIDAYS_BR_ISO);

function isoDay(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function isBusinessDay(d: Date): boolean {
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !HOLIDAYS.has(isoDay(d));
}


export function advanceBusinessDays(from: Date, days: number, timezone = "UTC"): Date {
  let remaining = Math.max(0, Math.trunc(days));
  if (remaining === 0) return new Date(from.getTime());
  const wallTime = partsInTimeZone(from, timezone);


  const cursor = new Date(Date.UTC(wallTime.ano, wallTime.mes - 1, wallTime.dia));
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (isBusinessDay(cursor)) remaining--;
  }
  const result = instantFor({
    ...wallTime,
    ano: cursor.getUTCFullYear(),
    mes: cursor.getUTCMonth() + 1,
    dia: cursor.getUTCDate(),
  }, timezone);
  return new Date(result.getTime() + from.getUTCMilliseconds());
}


export function isBrazilianBusinessDay(from: Date): boolean {
  return isBusinessDay(from);
}
