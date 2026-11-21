/** O motor de horários livres — função PURA, sem banco e sem relógio. */
import type { ScheduleWindow } from "@/lib/schemas/routing";

import { diaDaSemanaLocal, diaLocalISO, instanteDe, type HoraDeParede } from "./fuso";
import { duracaoEscolhidaValida } from "./duracao-escolhida";

/**
 * A jornada semanal da pessoa — lida de `attendant_availability.schedule`, que
 * continua sendo a fonte ÚNICA. A agenda lê; não duplica.
 */
export interface JornadaDaAgenda {
  timezone: string;
  windows: ScheduleWindow[];
}

/** Uma linha de `calendar_availability_exceptions`, já em vocabulário de domínio. */
export interface ExcecaoDeData {
  /** Data local, `YYYY-MM-DD` — a mesma régua de `diaLocalISO`. */
  data: string;
  /** `true` SUBTRAI a faixa do dia (ver `janelasDoDia`); não zera o dia por si só. */
  indisponivel: boolean;
  /** Minutos desde a meia-noite local. Dia inteiro é `0`…`1440`. */
  inicioMinuto: number;
  fimMinuto: number;
}

/** Um intervalo que já está tomado: agendamento do dono ou evento vindo do Google. */
export interface Ocupado {
  inicio: Date;
  fim: Date;
}

/** As regras do molde (`calendar_event_types`) que o motor precisa conhecer. */
export interface TipoDeAgendamento {
  duracaoMin: number;
  bufferAntesMin: number;
  bufferDepoisMin: number;
  /** Antecedência mínima para marcar (cal.com usa 120 por padrão). */
  avisoMinimoMin: number;
  /** Granularidade da grade. `null`/ausente ⇒ usa a duração. */
  intervaloMin?: number | null;
  /** Até quantos dias no futuro se pode marcar. */
  janelaDias: number;
}

/** Um horário oferecível. Instantes — quem exibe escolhe o fuso. */
export interface Slot {
  inicio: Date;
  fim: Date;
}

export interface EntradaDeHorariosLivres {
  jornada: JornadaDaAgenda;
  excecoes: ExcecaoDeData[];
  ocupados: Ocupado[];
  tipo: TipoDeAgendamento;
  /**
   * A duração ESCOLHIDA para ESTE atendimento, em minutos — ausente, vale a do
   * tipo (issue #3709).
   */
  duracaoMin?: number | null;
  de: Date;
  ate: Date;
  /** INJETADO. Nunca `new Date()` aqui dentro. */
  agora: Date;
}

const MINUTO = 60_000;
const DIA = 86_400_000;

/** Faixa em minutos desde a meia-noite LOCAL (é assim que a jornada é escrita). */
export interface FaixaEmMinutos {
  inicio: number;
  fim: number;
}

/** Faixa em instantes (`getTime()`) — é assim que um compromisso existe. */
export interface FaixaEmInstantes {
  inicio: number;
  fim: number;
}

function hhmmParaMinutos(hhmm: string): number {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
}

/** A data civil deslocada de N minutos, normalizada em UTC puro. */
export function paredeDeMinutos(ano: number, mes: number, dia: number, minuto: number): HoraDeParede {
  const base = new Date(Date.UTC(ano, mes - 1, dia, 0, 0, 0));
  base.setUTCMinutes(base.getUTCMinutes() + minuto);
  return {
    ano: base.getUTCFullYear(),
    mes: base.getUTCMonth() + 1,
    dia: base.getUTCDate(),
    hora: base.getUTCHours(),
    minuto: base.getUTCMinutes(),
  };
}

/**
 * Funde faixas que se sobrepõem ou se encostam, preservando a âncora da mais
 * à esquerda.
 */
export function unirFaixas(faixas: FaixaEmMinutos[]): FaixaEmMinutos[] {
  const ordenadas = [...faixas]
    .filter((f) => f.fim > f.inicio)
    .sort((a, b) => a.inicio - b.inicio || a.fim - b.fim);

  const unidas: FaixaEmMinutos[] = [];
  for (const faixa of ordenadas) {
    const ultima = unidas[unidas.length - 1];
    // `<=` funde também as contíguas: 09:00–12:00 e 12:00–18:00 são um bloco de
    // trabalho só, e a grade deve fluir através da emenda.
    if (ultima && faixa.inicio <= ultima.fim) {
      if (faixa.fim > ultima.fim) ultima.fim = faixa.fim;
      continue;
    }
    unidas.push({ ...faixa });
  }
  return unidas;
}

/** As faixas de trabalho de um dia — e o ponto onde a agenda diverge do roteamento. */
function janelasDoDia(
  jornada: JornadaDaAgenda,
  excecoesDoDia: ExcecaoDeData[],
  dow: number,
): FaixaEmMinutos[] {
  const disponiveis = excecoesDoDia.filter((e) => !e.indisponivel);

  const base: FaixaEmMinutos[] =
    disponiveis.length > 0
      ? disponiveis.map((e) => ({ inicio: e.inicioMinuto, fim: e.fimMinuto }))
      : jornada.windows
          .filter((w) => w.dow === dow)
          .map((w) => ({ inicio: hhmmParaMinutos(w.start), fim: hhmmParaMinutos(w.end) }));

  return unirFaixas(base);
}

/** O slot inflado pelos buffers — e é o SLOT que infla, não o compromisso. */
function slotInflado(inicio: number, fim: number, tipo: TipoDeAgendamento): FaixaEmInstantes {
  return {
    inicio: inicio - tipo.bufferAntesMin * MINUTO,
    fim: fim + tipo.bufferDepoisMin * MINUTO,
  };
}

/** Sobreposição estrita: encostar não é conflitar. */
export function colide(inicio: number, fim: number, faixa: FaixaEmInstantes): boolean {
  return inicio < faixa.fim && fim > faixa.inicio;
}

export function horariosLivres(entrada: EntradaDeHorariosLivres): Slot[] {
  const { jornada, excecoes, ocupados, tipo, de, ate, agora } = entrada;
  const fuso = jornada.timezone;
  const passo = tipo.intervaloMin ?? tipo.duracaoMin;
  // A duração do SLOT: a escolhida na marcação quando ela é sensata, senão a do
  // molde.
  const duracao = duracaoEscolhidaValida(entrada.duracaoMin) ? entrada.duracaoMin : tipo.duracaoMin;
  if (passo <= 0 || duracao <= 0) return [];

  // Os dois cortes do tempo, resolvidos uma vez: o começo é o mais tarde entre
  // o que se pediu e o aviso mínimo;
  const naoAntesDe = Math.max(de.getTime(), agora.getTime() + tipo.avisoMinimoMin * MINUTO);
  const naoDepoisDe = Math.min(ate.getTime(), agora.getTime() + tipo.janelaDias * DIA);
  if (naoAntesDe > naoDepoisDe) return [];

  // Os compromissos, em instantes. Os bloqueios por exceção entram por dia, no
  // laço — eles nascem em minutos de parede e só viram instante lá dentro.
  const compromissos: FaixaEmInstantes[] = ocupados.map((o) => ({
    inicio: o.inicio.getTime(),
    fim: o.fim.getTime(),
  }));

  const excecoesPorData = new Map<string, ExcecaoDeData[]>();
  for (const e of excecoes) {
    const doDia = excecoesPorData.get(e.data);
    if (doDia) doDia.push(e);
    else excecoesPorData.set(e.data, [e]);
  }

  // Caminhamos por DIA LOCAL, com um dia de margem de cada lado: o fuso desloca
  // as bordas, e o primeiro slot de um dia local pode cair no dia UTC anterior.
  const primeiro = diaLocalISO(new Date(naoAntesDe - DIA), fuso);
  const ultimo = diaLocalISO(new Date(naoDepoisDe + DIA), fuso);

  const slots: Slot[] = [];
  for (let dataISO = primeiro; dataISO <= ultimo; dataISO = diaSeguinte(dataISO)) {
    const { ano, mes, dia } = dataCivil(dataISO);

    // O meio-dia local como âncora do dia: é o instante que nunca cai numa
    // virada de horário de verão (elas acontecem de madrugada), então ler o dia …
    const meioDia = instanteDe({ ano, mes, dia, hora: 12, minuto: 0 }, fuso);
    const dow = diaDaSemanaLocal(meioDia, fuso);

    const excecoesDoDia = excecoesPorData.get(dataISO) ?? [];
    const emInstantes = (f: FaixaEmMinutos | ExcecaoDeData): FaixaEmInstantes => {
      const inicio = "inicio" in f ? f.inicio : f.inicioMinuto;
      const fim = "inicio" in f ? f.fim : f.fimMinuto;
      return {
        inicio: instanteDe(paredeDeMinutos(ano, mes, dia, inicio), fuso).getTime(),
        fim: instanteDe(paredeDeMinutos(ano, mes, dia, fim), fuso).getTime(),
      };
    };

    // ⚠️ O BLOQUEIO POR EXCEÇÃO CONTA COMO OCUPADO PARA EFEITO DE BUFFER.
    const bloqueiosDoDia = [
      ...compromissos,
      ...excecoesDoDia.filter((e) => e.indisponivel).map(emInstantes),
    ];

    for (const faixa of janelasDoDia(jornada, excecoesDoDia, dow)) {
      const fimDaFaixa = instanteDe(paredeDeMinutos(ano, mes, dia, faixa.fim), fuso).getTime();

      for (let minuto = faixa.inicio; ; minuto += passo) {
        const inicio = instanteDe(paredeDeMinutos(ano, mes, dia, minuto), fuso).getTime();
        const fim = inicio + duracao * MINUTO;

        // O slot inteiro precisa caber na faixa publicada. Comparação em
        // INSTANTES, não em minutos de parede:
        if (fim > fimDaFaixa) break;

        if (inicio < naoAntesDe) continue;
        if (inicio > naoDepoisDe) break;

        const comFolga = slotInflado(inicio, fim, tipo);
        if (bloqueiosDoDia.some((b) => colide(comFolga.inicio, comFolga.fim, b))) continue;

        slots.push({ inicio: new Date(inicio), fim: new Date(fim) });
      }
    }
  }

  // ⚠️ DOIS HORÁRIOS NÃO PODEM SER O MESMO INSTANTE.
  const porInstante = new Map<number, Slot>();
  for (const slot of slots) {
    if (!porInstante.has(slot.inicio.getTime())) porInstante.set(slot.inicio.getTime(), slot);
  }

  return [...porInstante.values()].sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
}

/** `YYYY-MM-DD` → data civil. Uma função só, para o tipo não virar `number | undefined`. */
function dataCivil(dataISO: string): { ano: number; mes: number; dia: number } {
  const [ano = 0, mes = 1, dia = 1] = dataISO.split("-").map(Number);
  return { ano, mes, dia };
}

/** Próxima data civil em `YYYY-MM-DD`, normalizada em UTC (sem horário de verão pelo caminho). */
function diaSeguinte(dataISO: string): string {
  const { ano, mes, dia } = dataCivil(dataISO);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  d.setUTCDate(d.getUTCDate() + 1);
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${dois(d.getUTCMonth() + 1)}-${dois(d.getUTCDate())}`;
}
