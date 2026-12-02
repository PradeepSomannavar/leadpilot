import { diaLocalISO, partesNoFuso } from "@/lib/agenda/fuso";

export const MINIMO_DE_PROFISSIONAIS_DO_QUADRO = 2;

export function quadroDisponivel(professionalsWithCalendar: number): boolean {
  return professionalsWithCalendar >= MINIMO_DE_PROFISSIONAIS_DO_QUADRO;
}

export interface ColunaDoQuadro {
  minuto: number;
  rotulo: string;
  cheia: boolean;
}

export const PASSOS_DO_QUADRO = [15, 30, 60] as const;
export type PassoDoQuadro = (typeof PASSOS_DO_QUADRO)[number];

function hhmm(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function colunasDoQuadro(
  firstTime: number,
  lastTime: number,
  stepMin: PassoDoQuadro,
): ColunaDoQuadro[] {
  const columns: ColunaDoQuadro[] = [];
  for (let m = firstTime * 60; m < (lastTime + 1) * 60; m += stepMin) {
    columns.push({ minuto: m, rotulo: hhmm(m), cheia: m % 60 === 0 });
  }
  return columns;
}

export function minutoNoDia(instant: Date, isoDay: string, timezone: string): number {
  const day = diaLocalISO(instant, timezone);
  if (day < isoDay) return 0;
  if (day > isoDay) return 24 * 60;
  const p = partesNoFuso(instant, timezone);
  return p.hora * 60 + p.minuto;
}

export interface PedacoDoQuadro<T> {
  item: T;
  comeca: string;
  termina: string;
}

export interface PosicaoNoQuadro<T> {
  item: T;
  coluna: number;
  colunas: number;
  faixa: number;
}

export function posicionarNaLinha<T>(
  pieces: Array<PedacoDoQuadro<T>>,
  columns: ColunaDoQuadro[],
  stepMin: number,
  isoDay: string,
  timezone: string,
): { posicoes: Array<PosicaoNoQuadro<T>>; faixas: number } {
  const first = columns[0];
  const last = columns[columns.length - 1];
  if (!first || !last) return { posicoes: [], faixas: 1 };
  const startOfWindow = first.minuto;
  const endOfWindow = last.minuto + stepMin;

  const inside = pieces
    .map((p) => {
      const from = Math.max(minutoNoDia(new Date(p.comeca), isoDay, timezone), startOfWindow);
      const until = Math.min(minutoNoDia(new Date(p.termina), isoDay, timezone), endOfWindow);
      return { p, de: from, ate: until };
    })
    .filter(({ de: from, ate: until }) => until > from)
    .sort((a, b) => a.de - b.de || b.ate - a.ate);

  const endOfRange: number[] = [];
  const positions: Array<PosicaoNoQuadro<T>> = [];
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

export interface HorarioLivreDoQuadro {
  instante: string;
  rotulo: string;
}

export function livresPorColuna(
  free: HorarioLivreDoQuadro[],
  columns: ColunaDoQuadro[],
  stepMin: number,
  isoDay: string,
  timezone: string,
): Array<HorarioLivreDoQuadro | null> {
  const byColumn: Array<HorarioLivreDoQuadro | null> = columns.map(() => null);
  const first = columns[0];
  if (!first) return byColumn;
  for (const freeLocal of free) {
    const instant = new Date(freeLocal.instante);
    if (diaLocalISO(instant, timezone) !== isoDay) continue;
    const minute = minutoNoDia(instant, isoDay, timezone);
    const index = Math.floor((minute - first.minuto) / stepMin);
    if (index < 0 || index >= columns.length) continue;
    const current = byColumn[index];
    if (!current || new Date(current.instante).getTime() > instant.getTime())
      byColumn[index] = freeLocal;
  }
  return byColumn;
}
