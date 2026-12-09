import { validTimeZone } from "@/lib/reports/atividades";

export const DEFAULT_TZ = "UTC";

export const MAX_WINDOW_DAYS = 400;

export function periodExceedsCap(of: string, until: string): boolean {
  const days = (Date.parse(`${until}T00:00:00Z`) - Date.parse(`${of}T00:00:00Z`)) / 86_400_000;
  return days > MAX_WINDOW_DAYS;
}

export function reportTimeZone(tz: string | null | undefined): string {
  const clean = (tz ?? "").trim();
  return clean !== "" && validTimeZone(clean) ? clean : DEFAULT_TZ;
}

export function nextDay(data: string): string {
  const [yearLocal, monthLocal, dayLocal] = data.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(yearLocal, monthLocal - 1, dayLocal + 1)).toISOString().slice(0, 10);
}

export function localParts(
  instant: Date,
  tz: string,
): { ano: number; mes: number; dia: number; hora: number; minuto: number; segundo: number } {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(instant)) parts[part.type] = part.value;
  return {
    ano: Number(parts.year),
    mes: Number(parts.month),
    dia: Number(parts.day),
    hora: Number(parts.hour),
    minuto: Number(parts.minute),
    segundo: Number(parts.second),
  };
}

export function dateInTimeZone(instantLocal: Date, tz: string): string {
  const p = localParts(instantLocal, tz);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${two(p.mes)}-${two(p.dia)}`;
}

export function startOfDay(data: string, tz: string): Date {
  const desired = Date.parse(`${data}T00:00:00Z`);
  const first = offsetOf(desired, tz);
  const attempt = desired - first;
  const secondLocal = offsetOf(attempt, tz);
  return new Date(secondLocal === first ? attempt : desired - secondLocal);
}

function offsetOf(instantUtcMs: number, tz: string): number {
  const p = localParts(new Date(instantUtcMs), tz);
  const localAsUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return localAsUtc - instantUtcMs;
}

export interface ReportWindow {
  de: string;
  ate: string;
  tz: string;
  from: string;
  to: string;
}

export function reportWindow(ofLocal: string, untilLocal: string, tz: string): ReportWindow {
  const timezone = reportTimeZone(tz);
  return {
    de: ofLocal,
    ate: untilLocal,
    tz: timezone,
    from: startOfDay(ofLocal, timezone).toISOString(),
    to: startOfDay(nextDay(untilLocal), timezone).toISOString(),
  };
}

export function defaultPeriod(now: Date, tz: string): { de: string; ate: string } {
  const timezoneLocal = reportTimeZone(tz);
  const today = dateInTimeZone(now, timezoneLocal);
  return { de: `${today.slice(0, 7)}-01`, ate: today };
}
