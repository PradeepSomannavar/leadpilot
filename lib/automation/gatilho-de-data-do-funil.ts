

export const GATILHO_DE_DATA_DO_FUNIL = "lead.date_field_due";


export const DIAS_MIN = -3650;
export const DIAS_MAX = 3650;


export interface ConfigDoGatilhoDeData {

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


export function somarDias(day: string, days: number): string {
  const target = dateOfValue(day);
  if (!target || !Number.isInteger(days)) return "";

  const [year, month, d] = target.split("-").map(Number);
  if (year === undefined || month === undefined || d === undefined) return "";
  const base = Date.UTC(year, month - 1, d) + days * 86_400_000;
  return new Date(base).toISOString().slice(0, 10);
}


export function diaAlvo(todayLocal: string, days: number): string {
  return somarDias(todayLocal, days);
}


export function diaBrasileiro(day: string): string {
  const target = dateOfValue(day);
  if (!target) return "";
  const [year, month, d] = target.split("-");
  return `${d}/${month}/${year}`;
}


export function casaNaData(value: unknown, todayLocal: string, days: number): boolean {
  const today = dateOfValue(todayLocal);
  const data = dateOfValue(value);
  if (!today || !data || !Number.isInteger(days)) return false;

  return diaAlvo(today, days) === data;
}


export function regraDoEvento(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const id = (payload as Record<string, unknown>).rule_id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}


export function chaveDeDisparo(ruleId: string, leadId: string): string {
  return `${ruleId}:${leadId}`;
}


export function chaveDeDisparoComValor(ruleId: string, leadId: string, value: unknown): string {
  return `${ruleId}:${leadId}:${valorNormalizado(value)}`;
}


export function valorNormalizado(value: unknown): string {
  return typeof value === "string" ? somarDias(value, 0) : "";
}


export function naoDisparados(
  leads: readonly string[],
  alreadyIssued: ReadonlySet<string>,
  ruleId: string,
): string[] {
  return leads.filter((lead) => !alreadyIssued.has(chaveDeDisparo(ruleId, lead)));
}


export function configDoGatilhoDeData(raw: unknown): ConfigDoGatilhoDeData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const { pipeline_id: pipelineId, campo: field, dias: days } = raw as Record<string, unknown>;
  if (typeof pipelineId !== "string" || !pipelineId.trim()) return null;
  if (typeof field !== "string" || !field.trim()) return null;
  if (!Number.isInteger(days)) return null;

  const n = days as number;
  if (n < DIAS_MIN || n > DIAS_MAX) return null;

  return { pipeline_id: pipelineId.trim(), campo: field.trim(), dias: n };
}
