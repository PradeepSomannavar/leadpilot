

export const GATILHO_DE_DATA_DO_FUNIL = "lead.date_field_due";


export const MIN_DAYS = -3650;
export const MAX_DAYS = 3650;


export interface DateTriggerConfig {

  pipeline_id: string;

  campo: string;

  dias: number;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;
const BRAZILIAN = /^(\d{2})\/(\d{2})\/(\d{4})$/;


function dateOfValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();

  const iso = ISO.exec(text);
  if (iso) {
    const [, year, month, day] = iso;
    if (year && month && day) return validDate(year, month, day);
  }

  const brazilian = BRAZILIAN.exec(text);
  if (brazilian) {
    const [, day, month, year] = brazilian;
    if (year && month && day) return validDate(year, month, day);
  }

  return null;
}

function validDate(year: string, month: string, day: string): string | null {
  const a = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;

  const data = new Date(Date.UTC(a, m - 1, d));
  const coherent =
    data.getUTCFullYear() === a && data.getUTCMonth() === m - 1 && data.getUTCDate() === d;
  return coherent ? `${year}-${month}-${day}` : null;
}


export function addDays(day: string, days: number): string {
  const target = dateOfValue(day);
  if (!target || !Number.isInteger(days)) return "";

  const [year, month, d] = target.split("-").map(Number);
  if (year === undefined || month === undefined || d === undefined) return "";
  const base = Date.UTC(year, month - 1, d) + days * 86_400_000;
  return new Date(base).toISOString().slice(0, 10);
}


export function targetDay(todayLocal: string, days: number): string {
  return addDays(todayLocal, days);
}


export function brazilianDay(day: string): string {
  const target = dateOfValue(day);
  if (!target) return "";
  const [year, month, d] = target.split("-");
  return `${d}/${month}/${year}`;
}


export function matchesDate(value: unknown, todayLocal: string, days: number): boolean {
  const today = dateOfValue(todayLocal);
  const data = dateOfValue(value);
  if (!today || !data || !Number.isInteger(days)) return false;

  return targetDay(today, days) === data;
}


export function eventRule(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const id = (payload as Record<string, unknown>).rule_id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}


export function triggerKey(ruleId: string, leadId: string): string {
  return `${ruleId}:${leadId}`;
}


export function triggerKeyWithValue(ruleId: string, leadId: string, value: unknown): string {
  return `${ruleId}:${leadId}:${normalizedValue(value)}`;
}


export function normalizedValue(value: unknown): string {
  return typeof value === "string" ? addDays(value, 0) : "";
}


export function notTriggered(
  leads: readonly string[],
  alreadyIssued: ReadonlySet<string>,
  ruleId: string,
): string[] {
  return leads.filter((lead) => !alreadyIssued.has(triggerKey(ruleId, lead)));
}


export function dateTriggerConfig(raw: unknown): DateTriggerConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const { pipeline_id: pipelineId, campo: field, dias: days } = raw as Record<string, unknown>;
  if (typeof pipelineId !== "string" || !pipelineId.trim()) return null;
  if (typeof field !== "string" || !field.trim()) return null;
  if (!Number.isInteger(days)) return null;

  const n = days as number;
  if (n < MIN_DAYS || n > MAX_DAYS) return null;

  return { pipeline_id: pipelineId.trim(), campo: field.trim(), dias: n };
}
