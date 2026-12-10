/** Vocabulário da Agenda — em pt-br, como o resto do produto. */

/** As três visões da grade. A semana é o padrão de quem atende. */
export type CalendarView = "dia" | "semana" | "mes" | "quadro";

/** Índice da trilha de cor, 1..8 — casa com `--agenda-pessoa-N` no globals.css. */
export type ColorTrack = CalendarTrack;

export type Person = {
  id: string;
  nome: string;
  /** Atribuída na entrada da pessoa na organização, não sorteada a cada render. */
  trilha: ColorTrack;
};

/** O VOCABULÁRIO DE BANCO NÃO MORA AQUI — é importado. */
export type { AppointmentOrigin, AppointmentState } from "@/lib/calendar/types";

import type { AppointmentOrigin, AppointmentState, CalendarTrack } from "@/lib/calendar/types";

export type Appointment = {
  revision?:number;
  id: string;
  titulo: string;
  /** Quem vai ser atendido. Ausente em ocupação vinda do Google. */
  quemSeraAtendido?: string;
  /** Quem atende — é dele a cor do bloco. */
  responsavelId: string;
  /** Pessoas da equipe convidadas: o compromisso também é da agenda delas (#4006). */
  convidadosDaEquipe?: string[];
  /** ISO-8601. */
  comeca: string;
  termina: string;
  tipo?: string;
  /** `calendar_event_types.id` — remarcar segue o tipo DO compromisso. Ausente no Google. */
  tipoId?: string | null;
  local?: string;
  origem: AppointmentOrigin;
  situacao: AppointmentState;
};

/** Um horário oferecido pelo painel de marcação. */
export type AvailableSlot = {
  /** ISO-8601 do início. */
  instante: string;
  /** Rótulo já formatado no fuso de apresentação (ex.: "09:30"). */
  rotulo: string;
};
