import { fusoValido } from "@/lib/reports/atividades";

export const TZ_PADRAO = "UTC";

export const JANELA_MAXIMA_DIAS = 400;

export function periodoPassaDoTeto(of: string, until: string): boolean {
  const days = (Date.parse(`${until}T00:00:00Z`) - Date.parse(`${of}T00:00:00Z`)) / 86_400_000;
  return days > JANELA_MAXIMA_DIAS;
}

export function fusoDoRelatorio(tz: string | null | undefined): string {
  const clean = (tz ?? "").trim();
  return clean !== "" && fusoValido(clean) ? clean : TZ_PADRAO;
}

export function proximoDia(data: string): string {
  const [yearLocal, monthLocal, dayLocal] = data.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(yearLocal, monthLocal - 1, dayLocal + 1)).toISOString().slice(0, 10);
}

export function partesLocais(
  instant: Date,
  tz: string,
): { ano: number; mes: number; dia: number; hora: number; minuto: number; segundo: number } {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(instant)) parts[part.type] = part.value;
  return {
    ano: Number(parts.year),
    mes: Number(parts.month),
    dia: Number(parts.day),
    hora: Number(parts.hour),
    minuto: Number(parts.minute),
    segundo: Number(parts.second),
  };
}

export function dataNoFuso(instantLocal: Date, tz: string): string {
  const p = partesLocais(instantLocal, tz);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${two(p.mes)}-${two(p.dia)}`;
}

export function inicioDoDia(data: string, tz: string): Date {
  const desired = Date.parse(`${data}T00:00:00Z`);
  const first = offsetOf(desired, tz);
  const attempt = desired - first;
  const secondLocal = offsetOf(attempt, tz);
  return new Date(secondLocal === first ? attempt : desired - secondLocal);
}

function offsetOf(instantUtcMs: number, tz: string): number {
  const p = partesLocais(new Date(instantUtcMs), tz);
  const localAsUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return localAsUtc - instantUtcMs;
}

export interface JanelaDoRelatorio {
  de: string;
  ate: string;
  tz: string;
  from: string;
  to: string;
}

export function janelaDoRelatorio(ofLocal: string, untilLocal: string, tz: string): JanelaDoRelatorio {
  const timezone = fusoDoRelatorio(tz);
  return {
    de: ofLocal,
    ate: untilLocal,
    tz: timezone,
    from: inicioDoDia(ofLocal, timezone).toISOString(),
    to: inicioDoDia(proximoDia(untilLocal), timezone).toISOString(),
  };
}

export function periodoPadrao(now: Date, tz: string): { de: string; ate: string } {
  const timezoneLocal = fusoDoRelatorio(tz);
  const today = dataNoFuso(now, timezoneLocal);
  return { de: `${today.slice(0, 7)}-01`, ate: today };
}
