import { instantFor } from "./time-zone";
import { minutesToWallTime } from "./available-slots";
import { readWorkingHoursFromDb } from "./working-hours";

export type ScheduleClosure = {
  id: string;
  responsavelId: string;
  /** ISO-8601 (UTC). */
  comeca: string;
  termina: string;
  motivo: string | null;
};

export function exceptionsTimeZone(databaseSchedule: unknown, organizationTimezone: string): string {
  const reading = readWorkingHoursFromDb(databaseSchedule);
  return reading.ok ? reading.jornada.timezone : organizationTimezone;
}

export function exceptionInstants(
  row: { exception_date: string; start_minute: number; end_minute: number },
  timezone: string,
): { comeca: string; termina: string } {
  const [year = 1970, month = 1, day = 1] = row.exception_date.split("-").map(Number);
  return {
    comeca: instantFor(minutesToWallTime(year, month, day, row.start_minute), timezone).toISOString(),
    termina: instantFor(minutesToWallTime(year, month, day, row.end_minute), timezone).toISOString(),
  };
}
