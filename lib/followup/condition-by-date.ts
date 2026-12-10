import { DEFAULT_TIME_ZONE, validTimeZone } from "@/lib/time/time-zones";



export const OPS_DE_DATA = ["passou_ha", "falta_para"] as const;
export type OpDeData = (typeof OPS_DE_DATA)[number];

export function ehOpDeData(op: string): op is OpDeData {
  return (OPS_DE_DATA as readonly string[]).includes(op);
}


interface Day {
  ano: number;
  mes: number;
  dia: number;
}


const DATA_RX = /^(\d{4})-(\d{2})-(\d{2})/;


export function dayOfValue(valueLocal: unknown): Day | null {
  if (valueLocal instanceof Date) {
    if (Number.isNaN(valueLocal.getTime())) return null;
    return { ano: valueLocal.getUTCFullYear(), mes: valueLocal.getUTCMonth() + 1, dia: valueLocal.getUTCDate() };
  }
  if (typeof valueLocal !== "string") return null;
  const m = DATA_RX.exec(valueLocal.trim());
  if (!m) return null;
  const yearLocal = Number(m[1]);
  const monthLocal = Number(m[2]);
  const dayLocal = Number(m[3]);
  const reconstructed = new Date(Date.UTC(yearLocal, monthLocal - 1, dayLocal));
  if (
    reconstructed.getUTCFullYear() !== yearLocal ||
    reconstructed.getUTCMonth() + 1 !== monthLocal ||
    reconstructed.getUTCDate() !== dayLocal
  ) {
    return null;
  }
  return { ano: yearLocal, mes: monthLocal, dia: dayLocal };
}


export function dayInTimeZone(now: Date, timeZoneLocal: string | null | undefined): Day {
  const inEffect = timeZoneLocal && validTimeZone(timeZoneLocal) ? timeZoneLocal : DEFAULT_TIME_ZONE;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: inEffect,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const read = (typeLocal: string) => Number(parts.find((p) => p.type === typeLocal)?.value ?? NaN);
  return { ano: read("year"), mes: read("month"), dia: read("day") };
}


function daysBetween(of: Day, forValue: Day): number {
  const a = Date.UTC(of.ano, of.mes - 1, of.dia);
  const b = Date.UTC(forValue.ano, forValue.mes - 1, forValue.dia);
  return Math.round((b - a) / 86_400_000);
}


export function evaluateRelativeDate(input: {
  valor: unknown;
  op: OpDeData;
  dias: unknown;
  agora: Date;
  fuso: string | null | undefined;
}): boolean {
  const dayLocal2 = dayOfValue(input.valor);
  if (!dayLocal2) return false;

  const days = typeof input.dias === "number" ? input.dias : Number(input.dias);
  if (!Number.isFinite(days) || days < 0) return false;


  const distance = daysBetween(dayInTimeZone(input.agora, input.fuso), dayLocal2);


  if (input.op === "passou_ha") return -distance >= days;
  return distance >= days;
}
