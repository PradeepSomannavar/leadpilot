
import { partsInTimeZone } from "@/lib/calendar/time-zone";

export const CELL_STEP_MIN = 30;

export interface PublishedSlot {
  instante: string;
  rotulo: string;
}

export type ScheduleLockReason = "sem-jornada" | "erro" | "sem-vaga";

function minuteOfDay(iso: string, timezone: string): number {
  const p = partsInTimeZone(new Date(iso), timezone);
  return p.hora * 60 + p.minuto;
}

export function slotAtCell(
  published: readonly PublishedSlot[],
  minuteCell: number,
  timezone: string,
  stepMin: number = CELL_STEP_MIN,
): PublishedSlot | null {
  let chosen: PublishedSlot | null = null;
  let best = Number.POSITIVE_INFINITY;
  for (const h of published) {
    const m = minuteOfDay(h.instante, timezone);
    if (m < minuteCell || m >= minuteCell + stepMin) continue;
    if (m < best) {
      best = m;
      chosen = h;
    }
  }
  return chosen;
}

export function dragTarget(
  published: readonly PublishedSlot[],
  targetMinute: number,
  timezone: string,
  toleranceMin: number = CELL_STEP_MIN,
): PublishedSlot | null {
  let chosen: PublishedSlot | null = null;
  let best = Number.POSITIVE_INFINITY;
  for (const h of published) {
    const distance = Math.abs(minuteOfDay(h.instante, timezone) - targetMinute);
    if (distance > toleranceMin) continue;
    if (distance < best) {
      best = distance;
      chosen = h;
    }
  }
  return chosen;
}

export function adjacentPublishedSlot(
  published: readonly PublishedSlot[],
  currentMinute: number,
  direction: 1 | -1,
  timezone: string,
): PublishedSlot | null {
  let chosen: PublishedSlot | null = null;
  let best = Number.POSITIVE_INFINITY;
  for (const h of published) {
    const distance = (minuteOfDay(h.instante, timezone) - currentMinute) * direction;
    if (distance <= 0) continue;
    if (distance < best) {
      best = distance;
      chosen = h;
    }
  }
  return chosen;
}

export function blockRatio(entry: {
  motivo: ScheduleLockReason | null;
  ocupado: boolean;
  passado: boolean;
}): string {
  if (entry.passado) return "this time has already passed";
  if (entry.ocupado) return "there's already an appointment at this time";
  if (entry.motivo === "sem-jornada") return "you haven't published your hours yet";
  if (entry.motivo === "erro") return "I couldn't load the time slots";
  return "outside the hours you published";
}

export function minuteAtY(entry: {
  y: number;
  alturaDaHoraPx: number;
  primeiraHora: number;
}): number {
  return entry.primeiraHora * 60 + (entry.y / entry.alturaDaHoraPx) * 60;
}

export function containingCell(
  minute: number,
  stepMin: number = CELL_STEP_MIN,
): number {
  return Math.floor(minute / stepMin) * stepMin;
}
