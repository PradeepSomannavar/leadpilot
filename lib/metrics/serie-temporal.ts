
import { partsInTimeZone } from "@/lib/agenda/fuso";



export type Granularidade = "dia" | "semana" | "mes";


export const GRANULARIDADES: readonly Granularidade[] = ["dia", "semana", "mes"] as const;


export interface FechamentoDeGanho {

  closed_at: string | null;
}


export interface Janela {
  from: string;
  to: string;
}


export interface BaldeDeGanhos {

  balde: string;

  ganhos: number;
}


export function granularidadeValida(value: unknown): value is Granularidade {
  return value === "dia" || value === "semana" || value === "mes";
}


function dayOfCalendar(instant: Date, timezone: string): Date {
  const p = partsInTimeZone(instant, timezone);
  return new Date(Date.UTC(p.ano, p.mes - 1, p.dia));
}


function truncate(d: Date, granularity: Granularidade): Date {
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  if (granularity === "mes") return new Date(Date.UTC(year, month, 1));
  if (granularity === "dia") return new Date(Date.UTC(year, month, day));

  const sinceSecond = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(year, month, day - sinceSecond));
}


function advance(start: Date, granularity: Granularidade): Date {
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const day = start.getUTCDate();
  if (granularity === "mes") return new Date(Date.UTC(year, month + 1, 1));
  if (granularity === "dia") return new Date(Date.UTC(year, month, day + 1));
  return new Date(Date.UTC(year, month, day + 7));
}


function keyOfBucket(start: Date, granularity: Granularidade): string {
  const iso = start.toISOString().slice(0, 10);
  return granularity === "mes" ? iso.slice(0, 7) : iso;
}


export function agregarGanhos(
  won: readonly FechamentoDeGanho[] | null | undefined,
  window: Janela,
  granularity: string,
  timezone: string,
): BaldeDeGanhos[] {
  if (!granularidadeValida(granularity)) {
    throw new Error(`Invalid granularity: ${String(granularity)}`);
  }

  const start = new Date(window.from);
  const end = new Date(window.to);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return [];
  if (start.getTime() >= end.getTime()) return [];



  const buckets: BaldeDeGanhos[] = [];
  const indexByKey = new Map<string, number>();

  let cursor = truncate(dayOfCalendar(start, timezone), granularity);
  const last = truncate(dayOfCalendar(new Date(end.getTime() - 1), timezone), granularity);
  while (cursor.getTime() <= last.getTime()) {
    const key = keyOfBucket(cursor, granularity);
    indexByKey.set(key, buckets.length);
    buckets.push({ balde: key, ganhos: 0 });
    cursor = advance(cursor, granularity);
  }

  for (const wonLocal of won ?? []) {
    if (!wonLocal || typeof wonLocal.closed_at !== "string") continue;
    const when = new Date(wonLocal.closed_at);
    const instant = when.getTime();
    if (!Number.isFinite(instant)) continue;
    if (instant < start.getTime() || instant >= end.getTime()) continue;
    const index = indexByKey.get(
      keyOfBucket(truncate(dayOfCalendar(when, timezone), granularity), granularity),
    );
    if (index === undefined) continue;
    const bucket = buckets[index];
    if (bucket) bucket.ganhos += 1;
  }

  return buckets;
}


export function totalDeGanhos(buckets: readonly BaldeDeGanhos[]): number {
  return buckets.reduce((acc, b) => acc + b.ganhos, 0);
}
