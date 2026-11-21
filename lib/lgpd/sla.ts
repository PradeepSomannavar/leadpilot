/** LGPD SLA business-day calculator. */

import { HOLIDAYS_BR_ISO } from "./holidays-br";

const _defaultHolidays = new Set(HOLIDAYS_BR_ISO);

/**
 * Format a Date to YYYY-MM-DD (UTC-based, suitable for set lookup when
 * dates are constructed as UTC midnight + 1-day increments).
 */
function toISODateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns true when the given Date (treated as a UTC midnight point) is
 * a business day — not Saturday, not Sunday, not in the holidays set.
 */
function isBusinessDay(date: Date, holidays: Set<string>): boolean {
  const dow = date.getUTCDay(); // 0=Sun, 6=Sat
  if (dow === 0 || dow === 6) return false;
  return !holidays.has(toISODateStr(date));
}

/** Advance date by one calendar day (UTC). */
function addOneDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1));
}

// LENDO O DIA QUE A COLUNA GUARDA

/** `Date` → `"YYYY-MM-DD"` no MESMO eixo em que `computeDueAt` conta. */
function diaCivilDe(instante: Date): string {
  return toISODateStr(instante);
}

/** `"YYYY-MM-DD"` → milissegundos UTC; `null` quando a data não é uma data. */
function utcDeDiaCivil(dia: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const diaNum = Number(m[3]);
  // `Date.UTC` normaliza overflow em vez de recusar: "2026-13-45" voltaria como
  // janeiro de 2027, e um prazo lido torto viraria um prazo inventado.
  const ms = Date.UTC(ano, mes - 1, diaNum);
  const guardado = new Date(ms);
  if (
    guardado.getUTCFullYear() !== ano ||
    guardado.getUTCMonth() !== mes - 1 ||
    guardado.getUTCDate() !== diaNum
  ) {
    return null;
  }
  return Number.isFinite(ms) ? ms : null;
}

/**
 * O DIA CIVIL que `due_at` representa — `"YYYY-MM-DD"`, ou `null` quando o
 * valor não é uma data.
 */
export function diaDoPrazo(dueAt: string | Date | null | undefined): string | null {
  if (dueAt === null || dueAt === undefined) return null;
  const instante = typeof dueAt === "string" ? Date.parse(dueAt) : dueAt.getTime();
  if (!Number.isFinite(instante)) return null;
  return diaCivilDe(new Date(instante));
}

/**
 * Dias INTEIROS de atraso, contados em DIAS CIVIS. `0` enquanto o dia do prazo
 * não passou — um prazo vence ao FIM do dia, então o dia do prazo não está …
 */
export function diasDeAtraso(dueAt: string | Date | null | undefined, agora: Date): number {
  const prazo = diaDoPrazo(dueAt);
  if (prazo === null) return 0;
  const alvo = utcDeDiaCivil(prazo);
  const hoje = utcDeDiaCivil(diaCivilDe(agora));
  if (alvo === null || hoje === null) return 0;
  const dias = Math.round((hoje - alvo) / 86_400_000);
  // `-0` sai quando os dois dias são o mesmo, e `Object.is(-0, 0)` é falso: um
  // consumidor que compara com `toBe(0)` veria vermelho sem motivo nenhum.
  return dias === 0 ? 0 : dias;
}

/** Dias INTEIROS até o prazo: `0` = vence hoje, `1` = amanhã, negativo = passou. */
export function diasAtePrazo(dueAt: string | Date | null | undefined, agora: Date): number {
  const dias = diasDeAtraso(dueAt, agora);
  return dias === 0 ? 0 : -dias; // sem isto sai `-0` no dia do prazo
}

const HORA_MS = 3_600_000;
const DIA_MS = 86_400_000;

/**
 * O INSTANTE em que o dia guardado acaba — a meia-noite UTC do dia seguinte.
 * `null` quando o valor não é uma data.
 */
export function fimDoPrazo(dueAt: string | Date | null | undefined): Date | null {
  const prazo = diaDoPrazo(dueAt);
  if (prazo === null) return null;
  const inicio = utcDeDiaCivil(prazo);
  if (inicio === null) return null;
  return new Date(inicio + DIA_MS);
}

/** O corte de "o prazo EXPIRA em até `dias` dias", como instante. */
export function corteDaJanela(agora: Date, dias: number): Date {
  return new Date(agora.getTime() + (dias - 1) * DIA_MS);
}

/**
 * A fração (0..1) da janela entre o recebimento e o FIM do dia do prazo que já
 * passou — a barra das duas telas de detalhe.
 */
export function progressoDoPrazo(
  receivedAt: string | Date,
  dueAt: string | Date | null | undefined,
  agora: Date,
): number {
  const fim = fimDoPrazo(dueAt);
  const inicio = new Date(receivedAt).getTime();
  if (fim === null || !Number.isFinite(inicio)) return 0;
  const total = fim.getTime() - inicio;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, (agora.getTime() - inicio) / total));
}

/**
 * HORAS até o FIM do dia que `due_at` representa — `0` no último minuto do dia,
 * negativo depois dele. `null` quando o valor não é uma data.
 */
export function horasAteOFimDoPrazo(
  dueAt: string | Date | null | undefined,
  agora: Date,
): number | null {
  const fim = fimDoPrazo(dueAt);
  if (fim === null) return null;
  return (fim.getTime() - agora.getTime()) / HORA_MS;
}

/** O prazo no formato de quem lê — `"DD/MM/AAAA"`. */
export function prazoEmBr(dueAt: string | Date | null | undefined): string | null {
  const dia = diaDoPrazo(dueAt);
  if (dia === null) return null;
  const [ano, mes, diaDoMes] = dia.split("-");
  return `${diaDoMes}/${mes}/${ano}`;
}

/** Compute the due date for an LGPD SLA. */
export function computeDueAt(
  receivedAt: Date,
  businessDays: number,
  holidays: Set<string> = _defaultHolidays,
): Date {
  // Normalise to UTC midnight of the received day
  let cursor = new Date(
    Date.UTC(receivedAt.getUTCFullYear(), receivedAt.getUTCMonth(), receivedAt.getUTCDate()),
  );

  // If receivedAt itself is not a business day, advance to the first business day
  if (!isBusinessDay(cursor, holidays)) {
    cursor = addOneDay(cursor);
    while (!isBusinessDay(cursor, holidays)) {
      cursor = addOneDay(cursor);
    }
  }

  // Count N business days starting from (and including) the first business day
  let remaining = businessDays;
  while (remaining > 0) {
    cursor = addOneDay(cursor);
    if (isBusinessDay(cursor, holidays)) {
      remaining--;
    }
  }

  return cursor;
}
