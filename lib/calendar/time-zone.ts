import { localMoment } from "@/lib/routing/eligibility";

export interface WallTime {
  ano: number;
  mes: number;
  dia: number;
  hora?: number;
  minuto?: number;
  segundo?: number;
}

export type ParsedWallTime = Required<WallTime>;

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  const existing = FORMATTERS.get(timezone);
  if (existing) return existing;
  const newValue = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  FORMATTERS.set(timezone, newValue);
  return newValue;
}

export function partsInTimeZone(instant: Date, timezone: string): ParsedWallTime {
  const parts = formatter(timezone).formatToParts(instant);
  const number = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    ano: number("year"),
    mes: number("month"),
    dia: number("day"),
    hora: number("hour"),
    minuto: number("minute"),
    segundo: number("second"),
  };
}

export function offsetInMinutes(instant: Date, timezone: string): number {
  const p = partsInTimeZone(instant, timezone);
  const asIfUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  const instantInSeconds = Math.floor(instant.getTime() / 1000) * 1000;
  return (asIfUtc - instantInSeconds) / 60_000;
}

function full(wallTime: WallTime): Required<WallTime> {
  return {
    ano: wallTime.ano,
    mes: wallTime.mes,
    dia: wallTime.dia,
    hora: wallTime.hora ?? 0,
    minuto: wallTime.minuto ?? 0,
    segundo: wallTime.segundo ?? 0,
  };
}

function isRequestedTime(instant: Date, timezone: string, wallTime: Required<WallTime>): boolean {
  const read = partsInTimeZone(instant, timezone);
  return (
    read.ano === wallTime.ano &&
    read.mes === wallTime.mes &&
    read.dia === wallTime.dia &&
    read.hora === wallTime.hora &&
    read.minuto === wallTime.minuto
  );
}

export function instantFor(requestedWallTime: WallTime, timezone: string): Date {
  const wallTime = full(requestedWallTime);
  const target = Date.UTC(
    wallTime.ano,
    wallTime.mes - 1,
    wallTime.dia,
    wallTime.hora,
    wallTime.minuto,
    wallTime.segundo,
  );

  const first = target - offsetInMinutes(new Date(target), timezone) * 60_000;
  if (isRequestedTime(new Date(first), timezone, wallTime)) return new Date(first);

  const second = target - offsetInMinutes(new Date(first), timezone) * 60_000;
  if (isRequestedTime(new Date(second), timezone, wallTime)) return new Date(second);

  return new Date(Math.max(first, second));
}

export function wallDate(instant: Date, timezone: string): Date {
  const p = partsInTimeZone(instant, timezone);
  return new Date(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
}

export function localDayISO(instant: Date, timezone: string): string {
  const p = partsInTimeZone(instant, timezone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${two(p.mes)}-${two(p.dia)}`;
}

export function localDayOfWeek(instant: Date, timezone: string): number {
  return localMoment(instant, timezone).dow;
}
