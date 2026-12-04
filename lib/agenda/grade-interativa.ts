
import { partesNoFuso } from "@/lib/agenda/fuso";

export const PASSO_DA_CELULA_MIN = 30;

export interface HorarioPublicado {
  instante: string;
  rotulo: string;
}

export type MotivoDaGradeTravada = "sem-jornada" | "erro" | "sem-vaga";

function minuteOfDay(iso: string, timezone: string): number {
  const p = partesNoFuso(new Date(iso), timezone);
  return p.hora * 60 + p.minuto;
}

export function horarioNaCelula(
  published: readonly HorarioPublicado[],
  minuteCell: number,
  timezone: string,
  stepMin: number = PASSO_DA_CELULA_MIN,
): HorarioPublicado | null {
  let chosen: HorarioPublicado | null = null;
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

export function alvoDoArraste(
  published: readonly HorarioPublicado[],
  targetMinute: number,
  timezone: string,
  toleranceMin: number = PASSO_DA_CELULA_MIN,
): HorarioPublicado | null {
  let chosen: HorarioPublicado | null = null;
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

export function publicadoVizinho(
  published: readonly HorarioPublicado[],
  currentMinute: number,
  direction: 1 | -1,
  timezone: string,
): HorarioPublicado | null {
  let chosen: HorarioPublicado | null = null;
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

export function razaoDoBloco(entry: {
  motivo: MotivoDaGradeTravada | null;
  ocupado: boolean;
  passado: boolean;
}): string {
  if (entry.passado) return "this time has already passed";
  if (entry.ocupado) return "there's already an appointment at this time";
  if (entry.motivo === "sem-jornada") return "you haven't published your hours yet";
  if (entry.motivo === "erro") return "I couldn't load the time slots";
  return "outside the hours you published";
}

export function minutoSobY(entry: {
  y: number;
  alturaDaHoraPx: number;
  primeiraHora: number;
}): number {
  return entry.primeiraHora * 60 + (entry.y / entry.alturaDaHoraPx) * 60;
}

export function celulaQueContem(
  minute: number,
  stepMin: number = PASSO_DA_CELULA_MIN,
): number {
  return Math.floor(minute / stepMin) * stepMin;
}
