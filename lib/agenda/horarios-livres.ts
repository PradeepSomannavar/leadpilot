import type { ScheduleWindow } from "@/lib/schemas/routing";

import { diaDaSemanaLocal, diaLocalISO, instanteDe, type HoraDeParede } from "./fuso";
import { duracaoEscolhidaValida } from "./duracao-escolhida";

export interface JornadaDaAgenda {
  timezone: string;
  windows: ScheduleWindow[];
}

export interface ExcecaoDeData {
  data: string;
  indisponivel: boolean;
  inicioMinuto: number;
  fimMinuto: number;
}

export interface Ocupado {
  inicio: Date;
  fim: Date;
}

export interface TipoDeAgendamento {
  duracaoMin: number;
  bufferAntesMin: number;
  bufferDepoisMin: number;
  avisoMinimoMin: number;
  intervaloMin?: number | null;
  janelaDias: number;
}

export interface Slot {
  inicio: Date;
  fim: Date;
}

export interface EntradaDeHorariosLivres {
  jornada: JornadaDaAgenda;
  excecoes: ExcecaoDeData[];
  ocupados: Ocupado[];
  tipo: TipoDeAgendamento;
  duracaoMin?: number | null;
  de: Date;
  ate: Date;
  agora: Date;
}

const MINUTE = 60_000;
const DAY = 86_400_000;

export interface FaixaEmMinutos {
  inicio: number;
  fim: number;
}

export interface FaixaEmInstantes {
  inicio: number;
  fim: number;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
}

export function paredeDeMinutos(year: number, month: number, day: number, minute: number): HoraDeParede {
  const base = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  base.setUTCMinutes(base.getUTCMinutes() + minute);
  return {
    ano: base.getUTCFullYear(),
    mes: base.getUTCMonth() + 1,
    dia: base.getUTCDate(),
    hora: base.getUTCHours(),
    minuto: base.getUTCMinutes(),
  };
}

export function unirFaixas(ranges: FaixaEmMinutos[]): FaixaEmMinutos[] {
  const sorted = [...ranges]
    .filter((f) => f.fim > f.inicio)
    .sort((a, b) => a.inicio - b.inicio || a.fim - b.fim);

  const joined: FaixaEmMinutos[] = [];
  for (const range of sorted) {
    const last = joined[joined.length - 1];
    if (last && range.inicio <= last.fim) {
      if (range.fim > last.fim) last.fim = range.fim;
      continue;
    }
    joined.push({ ...range });
  }
  return joined;
}

function windowsOfDay(
  journey: JornadaDaAgenda,
  dayExceptions: ExcecaoDeData[],
  dow: number,
): FaixaEmMinutos[] {
  const available = dayExceptions.filter((e) => !e.indisponivel);

  const base: FaixaEmMinutos[] =
    available.length > 0
      ? available.map((e) => ({ inicio: e.inicioMinuto, fim: e.fimMinuto }))
      : journey.windows
          .filter((w) => w.dow === dow)
          .map((w) => ({ inicio: hhmmToMinutes(w.start), fim: hhmmToMinutes(w.end) }));

  return unirFaixas(base);
}

function inflatedSlot(start: number, end: number, type: TipoDeAgendamento): FaixaEmInstantes {
  return {
    inicio: start - type.bufferAntesMin * MINUTE,
    fim: end + type.bufferDepoisMin * MINUTE,
  };
}

export function colide(start: number, end: number, range: FaixaEmInstantes): boolean {
  return start < range.fim && end > range.inicio;
}

export function horariosLivres(entry: EntradaDeHorariosLivres): Slot[] {
  const { jornada: journey, excecoes: exceptions, ocupados: busy, tipo: type, de: from, ate: until, agora: now } = entry;
  const timezone = journey.timezone;
  const step = type.intervaloMin ?? type.duracaoMin;
  const duration = duracaoEscolhidaValida(entry.duracaoMin) ? entry.duracaoMin : type.duracaoMin;
  if (step <= 0 || duration <= 0) return [];

  const notBefore = Math.max(from.getTime(), now.getTime() + type.avisoMinimoMin * MINUTE);
  const notAfter = Math.min(until.getTime(), now.getTime() + type.janelaDias * DAY);
  if (notBefore > notAfter) return [];

  const appointments: FaixaEmInstantes[] = busy.map((o) => ({
    inicio: o.inicio.getTime(),
    fim: o.fim.getTime(),
  }));

  const exceptionsByDate = new Map<string, ExcecaoDeData[]>();
  for (const e of exceptions) {
    const ofDay = exceptionsByDate.get(e.data);
    if (ofDay) ofDay.push(e);
    else exceptionsByDate.set(e.data, [e]);
  }

  const first = diaLocalISO(new Date(notBefore - DAY), timezone);
  const lastLocal = diaLocalISO(new Date(notAfter + DAY), timezone);

  const slots: Slot[] = [];
  for (let isoDate = first; isoDate <= lastLocal; isoDate = nextDay(isoDate)) {
    const { ano: year, mes: month, dia: day } = civilDate(isoDate);

    const noon = instanteDe({ ano: year, mes: month, dia: day, hora: 12, minuto: 0 }, timezone);
    const dow = diaDaSemanaLocal(noon, timezone);

    const dayExceptions = exceptionsByDate.get(isoDate) ?? [];
    const atInstants = (f: FaixaEmMinutos | ExcecaoDeData): FaixaEmInstantes => {
      const start = "inicio" in f ? f.inicio : f.inicioMinuto;
      const end = "inicio" in f ? f.fim : f.fimMinuto;
      return {
        inicio: instanteDe(paredeDeMinutos(year, month, day, start), timezone).getTime(),
        fim: instanteDe(paredeDeMinutos(year, month, day, end), timezone).getTime(),
      };
    };

    const dayBlocks = [
      ...appointments,
      ...dayExceptions.filter((e) => e.indisponivel).map(atInstants),
    ];

    for (const range of windowsOfDay(journey, dayExceptions, dow)) {
      const endOfRange = instanteDe(paredeDeMinutos(year, month, day, range.fim), timezone).getTime();

      for (let minute = range.inicio; ; minute += step) {
        const start = instanteDe(paredeDeMinutos(year, month, day, minute), timezone).getTime();
        const end = start + duration * MINUTE;

        if (end > endOfRange) break;

        if (start < notBefore) continue;
        if (start > notAfter) break;

        const withSlack = inflatedSlot(start, end, type);
        if (dayBlocks.some((b) => colide(withSlack.inicio, withSlack.fim, b))) continue;

        slots.push({ inicio: new Date(start), fim: new Date(end) });
      }
    }
  }

  const byInstant = new Map<number, Slot>();
  for (const slot of slots) {
    if (!byInstant.has(slot.inicio.getTime())) byInstant.set(slot.inicio.getTime(), slot);
  }

  return [...byInstant.values()].sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
}

function civilDate(isoDate: string): { ano: number; mes: number; dia: number } {
  const [year = 0, month = 1, day = 1] = isoDate.split("-").map(Number);
  return { ano: year, mes: month, dia: day };
}

function nextDay(isoDate: string): string {
  const { ano: year, mes: month, dia: day } = civilDate(isoDate);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + 1);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
}
