
import { partsInTimeZone } from "@/lib/calendar/time-zone";


export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";


export const SWEEP_HOUR = 9;


export const MAX_PER_ORGANIZATION = 200;


export const BATCH_SIZE = 100;


export function organizationClock(now: Date, timezoneLocal: string): ReturnType<typeof partsInTimeZone> {
  return partsInTimeZone(now, timezoneLocal);
}


export function organizationTimeZone(timezone: string | null | undefined): string {
  return timezone?.trim() || DEFAULT_TIME_ZONE;
}


export function isSweepTime(now: Date, timezoneLocal: string, time = SWEEP_HOUR): boolean {
  return partsInTimeZone(now, timezoneLocal).hora === time;
}


export function localDay(now: Date, timezoneLocal: string): string {
  const { ano: year, mes: month, dia: day } = partsInTimeZone(now, timezoneLocal);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${year}-${two(month)}-${two(day)}`;
}
