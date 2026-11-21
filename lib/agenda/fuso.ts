/** Conversão de fuso da agenda — escrita UMA vez, e só aqui. */
import { localMoment } from "@/lib/routing/eligibility";

/** Hora de parede: o que o relógio da parede mostra, sem dizer em que fuso. */
export interface HoraDeParede {
  ano: number;
  /** 1-12 — mês do calendário, não o índice do `Date` do JS. */
  mes: number;
  dia: number;
  hora?: number;
  minuto?: number;
  segundo?: number;
}

/** O mesmo, já lido de um instante — com o segundo sempre presente. */
export type ParedeLida = Required<HoraDeParede>;

/**
 * Formatadores são caros de construir e o motor chama isto milhares de vezes
 * ao montar um mês de grade. Um por fuso, reaproveitado.
 */
const FORMATADORES = new Map<string, Intl.DateTimeFormat>();

function formatador(fuso: string): Intl.DateTimeFormat {
  const existente = FORMATADORES.get(fuso);
  if (existente) return existente;
  // Lança `RangeError` em fuso inexistente — de propósito. Quem chama já
  // validou com `fusoValido` (lib/tempo/fusos);
  const novo = new Intl.DateTimeFormat("en-US", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  FORMATADORES.set(fuso, novo);
  return novo;
}

/** O que o relógio de parede daquele fuso mostrava neste instante. */
export function partesNoFuso(instante: Date, fuso: string): ParedeLida {
  const partes = formatador(fuso).formatToParts(instante);
  const numero = (tipo: Intl.DateTimeFormatPartTypes): number =>
    Number(partes.find((p) => p.type === tipo)?.value ?? 0);
  return {
    ano: numero("year"),
    mes: numero("month"),
    dia: numero("day"),
    // ⚠️ `hourCycle: "h23"` é o que garante 00-23 aqui — medido neste runtime,
    // 24h × 5 fusos, nenhuma ocorrência de "24". A variante `hour12:
    hora: numero("hour"),
    minuto: numero("minute"),
    segundo: numero("second"),
  };
}

/** Offset do fuso NAQUELE instante, em minutos (São Paulo no inverno = -180). */
export function offsetEmMinutos(instante: Date, fuso: string): number {
  const p = partesNoFuso(instante, fuso);
  const comoSeFosseUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  // O instante truncado ao segundo: `formatToParts` não devolve milissegundo, e
  // sem truncar o offset viria com fração e nunca bateria com o de referência.
  const instanteEmSegundos = Math.floor(instante.getTime() / 1000) * 1000;
  return (comoSeFosseUtc - instanteEmSegundos) / 60_000;
}

/** Preenche os campos ausentes com 0 — meia-noite é `{ano, mes, dia}`. */
function completa(parede: HoraDeParede): Required<HoraDeParede> {
  return {
    ano: parede.ano,
    mes: parede.mes,
    dia: parede.dia,
    hora: parede.hora ?? 0,
    minuto: parede.minuto ?? 0,
    segundo: parede.segundo ?? 0,
  };
}

function ehAHoraPedida(instante: Date, fuso: string, parede: Required<HoraDeParede>): boolean {
  const lida = partesNoFuso(instante, fuso);
  return (
    lida.ano === parede.ano &&
    lida.mes === parede.mes &&
    lida.dia === parede.dia &&
    lida.hora === parede.hora &&
    lida.minuto === parede.minuto
  );
}

/** Hora de parede num fuso → o instante correspondente. */
export function instanteDe(paredePedida: HoraDeParede, fuso: string): Date {
  const parede = completa(paredePedida);
  const alvo = Date.UTC(
    parede.ano,
    parede.mes - 1,
    parede.dia,
    parede.hora,
    parede.minuto,
    parede.segundo,
  );

  // 1ª passada: o offset lido no palpite (o alvo interpretado como se fosse UTC).
  const primeiro = alvo - offsetEmMinutos(new Date(alvo), fuso) * 60_000;
  if (ehAHoraPedida(new Date(primeiro), fuso, parede)) return new Date(primeiro);

  // 2ª passada: o offset lido no instante que a 1ª encontrou. Corrige o caso em
  // que o palpite caiu do outro lado de uma virada.
  const segundo = alvo - offsetEmMinutos(new Date(primeiro), fuso) * 60_000;
  if (ehAHoraPedida(new Date(segundo), fuso, parede)) return new Date(segundo);

  // Nenhuma das duas bate: a hora pedida não existe naquele dia (salto do
  // horário de verão).
  return new Date(Math.max(primeiro, segundo));
}

/** O instante, redesenhado como se o NAVEGADOR estivesse no fuso pedido. */
export function dataDeParede(instante: Date, fuso: string): Date {
  const p = partesNoFuso(instante, fuso);
  return new Date(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
}

/** O dia local (`YYYY-MM-DD`) daquele instante — a régua que casa com a exceção por data. */
export function diaLocalISO(instante: Date, fuso: string): string {
  const p = partesNoFuso(instante, fuso);
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}`;
}

/** Dia da semana local, domingo = 0 — a mesma régua do `dow` da jornada. */
export function diaDaSemanaLocal(instante: Date, fuso: string): number {
  return localMoment(instante, fuso).dow;
}
