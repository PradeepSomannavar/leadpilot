import { localDayISO, partsInTimeZone } from "@/lib/calendar/time-zone";

export const MIN_PROFESSIONALS_FOR_BOARD = 2;

export function isBoardAvailable(professionalsWithCalendar: number): boolean {
  return professionalsWithCalendar >= MIN_PROFESSIONALS_FOR_BOARD;
}

export interface BoardColumn {
  minuto: number;
  rotulo: string;
  cheia: boolean;
}

export const BOARD_STEPS = [15, 30, 60] as const;
export type BoardStep = (typeof BOARD_STEPS)[number];

function hhmm(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function boardColumns(
  firstTime: number,
  lastTime: number,
  stepMin: BoardStep,
): BoardColumn[] {
  const columns: BoardColumn[] = [];
  for (let m = firstTime * 60; m < (lastTime + 1) * 60; m += stepMin) {
    columns.push({ minuto: m, rotulo: hhmm(m), cheia: m % 60 === 0 });
  }
  return columns;
}

export function minuteOfDay(instant: Date, isoDay: string, timezone: string): number {
  const day = localDayISO(instant, timezone);
  if (day < isoDay) return 0;
  if (day > isoDay) return 24 * 60;
  const p = partsInTimeZone(instant, timezone);
  return p.hora * 60 + p.minuto;
}

export interface BoardSegment<T> {
  item: T;
  comeca: string;
  termina: string;
}

export interface BoardPosition<T> {
  item: T;
  coluna: number;
  colunas: number;
  faixa: number;
}

export function positionOnTimeline<T>(
  pieces: Array<BoardSegment<T>>,
  columns: BoardColumn[],
  stepMin: number,
  isoDay: string,
  timezone: string,
): { posicoes: Array<BoardPosition<T>>; faixas: number } {
  const first = columns[0];
  const last = columns[columns.length - 1];
  if (!first || !last) return { posicoes: [], faixas: 1 };
  const startOfWindow = first.minuto;
  const endOfWindow = last.minuto + stepMin;

  const inside = pieces
    .map((p) => {
      const from = Math.max(minuteOfDay(new Date(p.comeca), isoDay, timezone), startOfWindow);
      const until = Math.min(minuteOfDay(new Date(p.termina), isoDay, timezone), endOfWindow);
      return { p, de: from, ate: until };
    })
    .filter(({ de: from, ate: until }) => until > from)
    .sort((a, b) => a.de - b.de || b.ate - a.ate);

  const endOfRange: number[] = [];
  const positions: Array<BoardPosition<T>> = [];
  for (const { p, de: from, ate: until } of inside) {
    const column = Math.floor((from - startOfWindow) / stepMin);
    const lastColumn = Math.ceil((until - startOfWindow) / stepMin);
    let range = endOfRange.findIndex((end) => end <= column);
    if (range === -1) {
      range = endOfRange.length;
      endOfRange.push(0);
    }
    endOfRange[range] = lastColumn;
    positions.push({ item: p.item, coluna: column, colunas: Math.max(lastColumn - column, 1), faixa: range });
  }
  return { posicoes: positions, faixas: Math.max(endOfRange.length, 1) };
}

export interface BoardAvailableSlot {
  instante: string;
  rotulo: string;
}

export function availableSlotsByColumn(
  free: BoardAvailableSlot[],
  columns: BoardColumn[],
  stepMin: number,
  isoDay: string,
  timezone: string,
): Array<BoardAvailableSlot | null> {
  const byColumn: Array<BoardAvailableSlot | null> = columns.map(() => null);
  const first = columns[0];
  if (!first) return byColumn;
  for (const freeLocal of free) {
    const instant = new Date(freeLocal.instante);
    if (localDayISO(instant, timezone) !== isoDay) continue;
    const minute = minuteOfDay(instant, isoDay, timezone);
    const index = Math.floor((minute - first.minuto) / stepMin);
    if (index < 0 || index >= columns.length) continue;
    const current = byColumn[index];
    if (!current || new Date(current.instante).getTime() > instant.getTime())
      byColumn[index] = freeLocal;
  }
  return byColumn;
}
