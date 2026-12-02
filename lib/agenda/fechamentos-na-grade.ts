import { instanteDe } from "./fuso";
import { paredeDeMinutos } from "./horarios-livres";
import { lerJornadaDoBanco } from "./jornada";

export type FechamentoDaGrade = {
  id: string;
  responsavelId: string;
  /** ISO-8601 (UTC). */
  comeca: string;
  termina: string;
  motivo: string | null;
};

export function fusoDasExcecoes(databaseSchedule: unknown, organizationTimezone: string): string {
  const reading = lerJornadaDoBanco(databaseSchedule);
  return reading.ok ? reading.jornada.timezone : organizationTimezone;
}

export function instantesDaExcecao(
  row: { exception_date: string; start_minute: number; end_minute: number },
  timezone: string,
): { comeca: string; termina: string } {
  const [year = 1970, month = 1, day = 1] = row.exception_date.split("-").map(Number);
  return {
    comeca: instanteDe(paredeDeMinutos(year, month, day, row.start_minute), timezone).toISOString(),
    termina: instanteDe(paredeDeMinutos(year, month, day, row.end_minute), timezone).toISOString(),
  };
}
