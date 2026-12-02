import type { Lead } from "@/lib/types/leads";




function chaveDoDia(data: Date): string {
  const month = String(data.getMonth() + 1).padStart(2, "0");
  const day = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${month}-${day}`;
}

export { chaveDoDia };

const RE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;


export function diaDe(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  const pieces = RE_DATE.exec(raw);
  if (pieces) {
    const [, yearTxt, monthTxt, dayTxt] = pieces;
    const year = Number(yearTxt);
    const month = Number(monthTxt);
    const day = Number(dayTxt);
    const checked = new Date(year, month - 1, day);
    const exists =
      checked.getFullYear() === year &&
      checked.getMonth() === month - 1 &&
      checked.getDate() === day;
    return exists ? `${yearTxt}-${monthTxt}-${dayTxt}` : null;
  }

  const full = new Date(raw);
  return Number.isNaN(full.getTime()) ? null : chaveDoDia(full);
}


export const LIMITE_DO_INTERVALO = 366;


export function diasDoNegocio(
  lead: Lead,
  field: string,
  fieldEnd?: string | null,
): string[] {
  const start = diaDe(lead.custom_fields?.[field]);
  if (!start) return [];
  if (!fieldEnd || fieldEnd === field) return [start];

  const end = diaDe(lead.custom_fields?.[fieldEnd]);
  if (!end || end < start) return [start];

  const [year1, month1, day1] = start.split("-").map(Number);
  const [year2, month2, day2] = end.split("-").map(Number);
  const cursor = new Date(year1!, month1! - 1, day1!);
  const limit = new Date(year2!, month2! - 1, day2!);

  const days: string[] = [];
  while (cursor <= limit && days.length < LIMITE_DO_INTERVALO) {
    days.push(chaveDoDia(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}


export function negociosPorDia(
  leads: readonly Lead[],
  field: string,
  fieldEnd?: string | null,
): Map<string, Lead[]> {
  const byDay = new Map<string, Lead[]>();
  for (const lead of leads) {
    for (const day of diasDoNegocio(lead, field, fieldEnd)) {
      const ofDay = byDay.get(day);
      if (ofDay) ofDay.push(lead);
      else byDay.set(day, [lead]);
    }
  }
  return byDay;
}


export function gradeDoMes(year: number, month: number): (Date | null)[] {
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const grid: (Date | null)[] = Array<Date | null>(firstDayOfWeek).fill(null);
  for (let day = 1; day <= daysInMonth; day++) grid.push(new Date(year, month, day));
  while (grid.length % 7 !== 0) grid.push(null);
  return grid;
}


export function diasDaSemana(data: Date): Date[] {
  const sunday = new Date(data.getFullYear(), data.getMonth(), data.getDate() - data.getDay());
  return Array.from({ length: 7 }, (_, i) =>
    new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + i),
  );
}
