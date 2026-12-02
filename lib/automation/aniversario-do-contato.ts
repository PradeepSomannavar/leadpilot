
import { somarDias } from "@/lib/automation/gatilho-de-data-do-funil";


export const DIAS_DE_ANTECEDENCIA_MIN = 0;
export const DIAS_DE_ANTECEDENCIA_MAX = 365;


export interface ConfigDoAniversario {

  dias_antecedencia: number;
}


export function configDoAniversario(raw: unknown): ConfigDoAniversario | null {
  if (raw === undefined || raw === null) return { dias_antecedencia: 0 };
  if (typeof raw !== "object" || Array.isArray(raw)) return null;

  const value = (raw as Record<string, unknown>).dias_antecedencia;
  if (value === undefined || value === null) return { dias_antecedencia: 0 };
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < DIAS_DE_ANTECEDENCIA_MIN || value > DIAS_DE_ANTECEDENCIA_MAX) return null;

  return { dias_antecedencia: value };
}


export function aniversarioDoAviso(todayLocal: string, daysOfNotice: number): string {
  if (!Number.isInteger(daysOfNotice)) return "";
  return somarDias(todayLocal, daysOfNotice);
}


export function anoDoAniversario(dateOfBirthday: string): number | null {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(dateOfBirthday);
  if (m === null) return null;
  return Number(m[1]);
}


function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}


export function aniversariosAlvo(todayLocal: string, daysOfNotice: number): number[] {
  const target = aniversarioDoAviso(todayLocal, daysOfNotice);
  if (!target) return [];

  const [year, month, day] = target.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return [];
  if (!year || !month || !day) return [];

  const md = month * 100 + day;
  return md === 228 && !isLeap(year) ? [228, 229] : [md];
}
