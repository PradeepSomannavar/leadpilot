/** LISTA DE ESPERA — QUEM QUER ENCAIXE E QUEM CABE NA VAGA QUE ABRIU. */
import { z } from "zod";

import { scheduleWindowSchema, type ScheduleWindow } from "@/lib/schemas/routing";
import { rotuloLocal } from "@/lib/tempo/agora";

import { diaDaSemanaLocal, partesNoFuso } from "./fuso";

/** A situação da inscrição. Espelha `calendar_waitlist_status_check`. */
export type SituacaoDaEspera = "waiting" | "offered" | "booked" | "expired" | "cancelled";

/** O "quero encaixe" de uma pessoa — uma linha de `calendar_waitlist`. */
export interface InscricaoNaEspera {
  id: string;
  contactId: string;
  eventTypeId: string;
  /** `null` = qualquer profissional que atenda o serviço. */
  ownerUserId: string | null;
  /** Vazio = qualquer horário. `dow` segue a régua do roteamento (0 = domingo). */
  janelas: ScheduleWindow[];
  antecedenciaMinimaHoras: number;
  /** `null` = sem prazo: vale até ser atendida ou cancelada. */
  validoAte: Date | null;
  /** Maior primeiro. Empate desempata pela ordem de chegada (`createdAt`). */
  urgencia: number;
  createdAt: Date;
  /** Início da última vaga que a pessoa recusou ou deixou vencer. */
  vagaRecusadaInicio?: Date | null;
}

/** A vaga que abriu: o intervalo que a desmarcação liberou. */
export interface VagaAberta {
  appointmentId: string;
  startsAt: Date;
  endsAt: Date;
  ownerUserId: string | null;
  /** Fuso da agenda — é nele que as janelas da inscrição são lidas. */
  timeZone: string;
}

/** O molde do atendimento, do jeito que a decisão precisa dele. */
export interface ServicoDaEspera {
  eventTypeId: string;
  nome: string;
  duracaoMinutos: number;
  avisoMinimoMinutos: number;
}

export type MotivoDeRecusa =
  | "vaga_no_passado"
  | "servico_nao_cabe"
  | "profissional_diferente"
  | "fora_da_janela"
  | "antecedencia_insuficiente"
  | "inscricao_vencida"
  | "vaga_ja_recusada";

export type DecisaoDeEncaixe =
  | { cabe: true }
  | { cabe: false; motivo: MotivoDeRecusa };

const MINUTOS_DA_OFERTA = z.number().int().min(1).max(1440);

/**
 * Os prazos da oferta são escolha de cada organização (doc 208): sem valor
 * padrão, sem fallback.
 */
export const configDaListaDeEsperaSchema = z
  .strictObject({
    ativa: z.boolean(),
    /** Quanto tempo, no máximo, a vaga fica segurada para uma pessoa. */
    prazo_maximo_minutos: MINUTOS_DA_OFERTA,
    /** Folga entre o fim do prazo e o início da vaga. */
    margem_antes_minutos: z.number().int().min(0).max(1440),
    /** Prazo menor que este não dá tempo de responder: a vaga nem é oferecida. */
    prazo_minimo_minutos: MINUTOS_DA_OFERTA,
  })
  .refine((c) => c.prazo_minimo_minutos <= c.prazo_maximo_minutos, {
    message: "The minimum notice can't be longer than the maximum.",
  });
export type ConfigDaListaDeEspera = z.infer<typeof configDaListaDeEsperaSchema>;

/** As janelas de uma inscrição, na escrita e na leitura: a mesma régua do roteamento. */
export const janelasDaEsperaSchema = z.array(scheduleWindowSchema).max(50);

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "HH:MM" em minutos desde a meia-noite. `null` = texto que não é hora. */
export function minutosDaParede(hora: string): number | null {
  const m = HHMM.exec(hora.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Minutos de parede e dia da semana LOCAIS daquele instante. */
function paredeLocal(instante: Date, fuso: string): { dow: number; minutos: number } {
  const p = partesNoFuso(instante, fuso);
  return { dow: diaDaSemanaLocal(instante, fuso), minutos: p.hora * 60 + p.minuto };
}

/** O atendimento inteiro cai numa janela oferecida? */
export function cabeNaJanela(
  janelas: readonly ScheduleWindow[],
  inicio: Date,
  duracaoMinutos: number,
  fuso: string,
): boolean {
  if (janelas.length === 0) return true;
  const { dow, minutos } = paredeLocal(inicio, fuso);
  const fim = minutos + duracaoMinutos;
  // Nada cruza a meia-noite neste módulo: quem termina depois dela não casa.
  if (fim > 24 * 60) return false;
  return janelas.some((janela) => {
    if (janela.dow !== dow) return false;
    const de = minutosDaParede(janela.start);
    const ate = minutosDaParede(janela.end);
    if (de === null || ate === null) return false;
    return minutos >= de && fim <= ate;
  });
}

/**
 * A vaga serve para esta inscrição? Devolve o MOTIVO da recusa, e não um
 * booleano:
 */
export function decideEncaixe(
  vaga: VagaAberta,
  servico: ServicoDaEspera,
  inscricao: InscricaoNaEspera,
  agora: Date,
): DecisaoDeEncaixe {
  const inicio = vaga.startsAt.getTime();
  const fimDaVaga = vaga.endsAt.getTime();
  if (inicio <= agora.getTime()) return { cabe: false, motivo: "vaga_no_passado" };
  if (inscricao.vagaRecusadaInicio?.getTime() === inicio) {
    return { cabe: false, motivo: "vaga_ja_recusada" };
  }
  const duracaoMs = servico.duracaoMinutos * 60_000;
  if (inicio + duracaoMs > fimDaVaga) return { cabe: false, motivo: "servico_nao_cabe" };
  if (inscricao.ownerUserId !== null && inscricao.ownerUserId !== vaga.ownerUserId) {
    return { cabe: false, motivo: "profissional_diferente" };
  }
  if (!cabeNaJanela(inscricao.janelas, vaga.startsAt, servico.duracaoMinutos, vaga.timeZone)) {
    return { cabe: false, motivo: "fora_da_janela" };
  }
  if (inscricao.validoAte !== null && inscricao.validoAte.getTime() < agora.getTime()) {
    return { cabe: false, motivo: "inscricao_vencida" };
  }
  const antecedenciaMs =
    Math.max(inscricao.antecedenciaMinimaHoras * 60, servico.avisoMinimoMinutos) * 60_000;
  if (inicio - agora.getTime() < antecedenciaMs) {
    return { cabe: false, motivo: "antecedencia_insuficiente" };
  }
  return { cabe: true };
}

/** A fila inteira, já na ordem de chamada — urgência primeiro, chegada depois. */
export function ordenarFila(inscricoes: readonly InscricaoNaEspera[]): InscricaoNaEspera[] {
  return [...inscricoes].sort(
    (a, b) =>
      b.urgencia - a.urgencia ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );
}

export interface CandidatoAoEncaixe {
  inscricao: InscricaoNaEspera;
  servico: ServicoDaEspera;
}

/**
 * Quem da fila CABE, na ordem de chamada. `servico` é consultado sob demanda
 * porque duas inscrições podem ser de atendimentos diferentes — e um molde …
 */
export function candidatosAoEncaixe(
  vaga: VagaAberta,
  fila: readonly InscricaoNaEspera[],
  servicoDe: (eventTypeId: string) => ServicoDaEspera | null,
  agora: Date,
): CandidatoAoEncaixe[] {
  const candidatos: CandidatoAoEncaixe[] = [];
  for (const inscricao of ordenarFila(fila)) {
    const servico = servicoDe(inscricao.eventTypeId);
    if (servico && decideEncaixe(vaga, servico, inscricao, agora).cabe) {
      candidatos.push({ inscricao, servico });
    }
  }
  return candidatos;
}

/** O primeiro da fila que cabe. */
export function escolherCandidato(
  vaga: VagaAberta,
  fila: readonly InscricaoNaEspera[],
  servicoDe: (eventTypeId: string) => ServicoDaEspera | null,
  agora: Date,
): CandidatoAoEncaixe | null {
  return candidatosAoEncaixe(vaga, fila, servicoDe, agora)[0] ?? null;
}

/**
 * Até quando a vaga fica segurada para a primeira pessoa da fila, pelos prazos
 * da organização: o teto, ou a margem antes do início, o que vier primeiro.
 */
export function prazoDaOferta(
  vaga: VagaAberta,
  agora: Date,
  config: ConfigDaListaDeEspera,
): Date | null {
  const limite = Math.min(
    vaga.startsAt.getTime() - config.margem_antes_minutos * 60_000,
    agora.getTime() + config.prazo_maximo_minutos * 60_000,
  );
  if (limite - agora.getTime() < config.prazo_minimo_minutos * 60_000) return null;
  return new Date(limite);
}

/** "terça 03/11 às 14:00, até 15:30" — o texto que o agente manda. */
export function textoDaOferta(
  vaga: VagaAberta,
  servico: ServicoDaEspera,
  expiraEm: Date,
): string {
  const quando = rotuloLocal(vaga.startsAt, vaga.timeZone);
  const limite = rotuloLocal(expiraEm, vaga.timeZone);
  const ate = limite.slice(-5);
  return (
    `${quando} opened up for ${servico.nome} (${servico.duracaoMinutos} min). Do you want this time? Reply YES by ${ate} — if I don't get a reply by then, it goes to the next person on the list.`
  );
}
