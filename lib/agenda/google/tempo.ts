
import { instanteDe, type HoraDeParede } from "@/lib/agenda/fuso";
import { fusoValido } from "@/lib/tempo/fusos";

const ONLY_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function primeiroInstanteDoDia(dateYmd: string, timezone: string): Date | null {
  const matched = ONLY_DATE.exec(dateYmd.trim());
  if (!matched) return null;
  const [, yearText, monthText, dayText] = matched;
  if (!yearText || !monthText || !dayText) return null;

  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  const conference = new Date(Date.UTC(year, month - 1, day));
  if (
    conference.getUTCFullYear() !== year ||
    conference.getUTCMonth() !== month - 1 ||
    conference.getUTCDate() !== day
  ) {
    return null;
  }

  if (!fusoValido(timezone)) return null;

  return instanteDe({ ano: year, mes: month, dia: day, hora: 0, minuto: 0, segundo: 0 }, timezone);
}

export function instanteDaParede(wallTime: HoraDeParede, timezone: string): Date | null {
  const { ano: year, mes: month, dia: day } = wallTime;
  const time = wallTime.hora ?? 0;
  const minute = wallTime.minuto ?? 0;
  const second = wallTime.segundo ?? 0;
  if (![year, month, day, time, minute, second].every((n) => Number.isInteger(n))) return null;

  const conference = new Date(Date.UTC(year, month - 1, day, time, minute, second));
  if (
    conference.getUTCFullYear() !== year ||
    conference.getUTCMonth() !== month - 1 ||
    conference.getUTCDate() !== day ||
    conference.getUTCHours() !== time ||
    conference.getUTCMinutes() !== minute ||
    conference.getUTCSeconds() !== second
  ) {
    return null;
  }
  if (!fusoValido(timezone)) return null;

  return instanteDe({ ano: year, mes: month, dia: day, hora: time, minuto: minute, segundo: second }, timezone);
}

export type { HoraDeParede };
