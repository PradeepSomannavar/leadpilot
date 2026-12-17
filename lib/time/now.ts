
import { partsInTimeZone, localDayOfWeek, offsetInMinutes } from "@/lib/calendar/time-zone";
import { DEFAULT_TIME_ZONE, validTimeZone } from "@/lib/time/time-zones";

const DAYS_OF_WEEK = [
  "domingo",
  "segunda-feira",
  "Tuesday",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
] as const;

const twoDigits = (n: number): string => String(n).padStart(2, "0");

export function renderNow(now: Date, timezone: string): string {
  const timezoneInEffect = validTimeZone(timezone) ? timezone : DEFAULT_TIME_ZONE;
  const p = partsInTimeZone(now, timezoneInEffect);
  const dayOfWeek = DAYS_OF_WEEK[localDayOfWeek(now, timezoneInEffect)] ?? "";

  return [
    "## Agora",
    `${dayOfWeek}, ${twoDigits(p.dia)}/${twoDigits(p.mes)}/${p.ano}, ` +
      `${twoDigits(p.hora)}:${twoDigits(p.minuto)} (${timezoneInEffect})`,
    `instante_absoluto: ${now.toISOString()}`,
    "This is where every date comes from: whatever the person says in words (\"tomorrow\", \"Thursday\", \"next week\") you work out from this date, never from memory. A tool that asks for an instant receives the `instante_absoluto` format; with the person you speak naturally (\"Thursday at 2pm\").",
  ].join("\n");
}

export function localIsoWithOffset(instant: Date, timezoneLocal: string): string {
  const timezoneInEffectLocal = validTimeZone(timezoneLocal) ? timezoneLocal : DEFAULT_TIME_ZONE;
  const p = partsInTimeZone(instant, timezoneInEffectLocal);
  const offsetMin = Math.round(offsetInMinutes(instant, timezoneInEffectLocal));
  const signal = offsetMin < 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  const offsetHours = twoDigits(Math.floor(abs / 60));
  const offsetMinutes = twoDigits(abs % 60);
  return (
    `${p.ano}-${twoDigits(p.mes)}-${twoDigits(p.dia)}T` +
    `${twoDigits(p.hora)}:${twoDigits(p.minuto)}:${twoDigits(p.segundo)}` +
    `${signal}${offsetHours}:${offsetMinutes}`
  );
}

export function databaseInstant(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string" && value.trim() !== "") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

export function localLabel(instant: Date, timezoneLocal2: string): string {
  const timezoneInEffectLocal2 = validTimeZone(timezoneLocal2) ? timezoneLocal2 : DEFAULT_TIME_ZONE;
  const p = partsInTimeZone(instant, timezoneInEffectLocal2);
  const dayOfWeekLocal = DAYS_OF_WEEK[new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay()] ?? "";
  return `${dayOfWeekLocal} ${twoDigits(p.dia)}/${twoDigits(p.mes)} às ${twoDigits(p.hora)}:${twoDigits(p.minuto)}`;
}
