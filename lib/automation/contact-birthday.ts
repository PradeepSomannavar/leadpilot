
import { addDays } from "@/lib/automation/trigger-of-pipeline-date";


export const MIN_LEAD_TIME_DAYS = 0;
export const MAX_LEAD_TIME_DAYS = 365;


export interface BirthdayConfig {

  dias_antecedencia: number;
}


export function birthdayConfig(raw: unknown): BirthdayConfig | null {
  if (raw === undefined || raw === null) return { dias_antecedencia: 0 };
  if (typeof raw !== "object" || Array.isArray(raw)) return null;

  const value = (raw as Record<string, unknown>).dias_antecedencia;
  if (value === undefined || value === null) return { dias_antecedencia: 0 };
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < MIN_LEAD_TIME_DAYS || value > MAX_LEAD_TIME_DAYS) return null;

  return { dias_antecedencia: value };
}


export function noticeBirthday(todayLocal: string, daysOfNotice: number): string {
  if (!Number.isInteger(daysOfNotice)) return "";
  return addDays(todayLocal, daysOfNotice);
}


export function birthdayYear(dateOfBirthday: string): number | null {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(dateOfBirthday);
  if (m === null) return null;
  return Number(m[1]);
}


function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}


export function targetBirthdays(todayLocal: string, daysOfNotice: number): number[] {
  const target = noticeBirthday(todayLocal, daysOfNotice);
  if (!target) return [];

  const [year, month, day] = target.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return [];
  if (!year || !month || !day) return [];

  const md = month * 100 + day;
  return md === 228 && !isLeap(year) ? [228, 229] : [md];
}
