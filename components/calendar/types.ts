
export type CalendarView = "dia" | "semana" | "mes" | "quadro";

export type ColorTrack = CalendarTrack;

export type Person = {
  id: string;
  nome: string;
  trilha: ColorTrack;
};

export type { AppointmentOrigin, AppointmentState } from "@/lib/calendar/types";

import type { AppointmentOrigin, AppointmentState, CalendarTrack } from "@/lib/calendar/types";

export type Appointment = {
  revision?:number;
  id: string;
  titulo: string;
  quemSeraAtendido?: string;
  responsavelId: string;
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

export type AvailableSlot = {
  instante: string;
  rotulo: string;
};
