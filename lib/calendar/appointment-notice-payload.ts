
export interface AppointmentSlice {
  starts_at?: unknown;
  ends_at?: unknown;
  status?: unknown;
  location_kind?: unknown;
  event_type_id?: unknown;
}

export interface AppointmentServiceType {
  slug?: unknown;
  name?: unknown;
}

export interface NoticeInput {
  appointmentId: string;
  contactId: string | null;
  transicao: string;
  fuso: string;
  nomeDoTipo: string;
  compromisso?: AppointmentSlice | null;
  tipo?: AppointmentServiceType | null;
  leadIds?: string[];
  autor?: string | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

const isoDate = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function noticePayload(entry: NoticeInput): Record<string, unknown> {
  const appointment = entry.compromisso ?? null;
  const type = entry.tipo ?? null;

  const leadIds = (entry.leadIds ?? []).filter((id, i, a) => a.indexOf(id) === i);

  return {
    appointment_id: entry.appointmentId,
    contact_id: entry.contactId,
    event_type_name: entry.nomeDoTipo,
    time_zone: entry.fuso,
    transicao: entry.transicao,
    inicio: isoDate(appointment?.starts_at),
    fim: isoDate(appointment?.ends_at),
    situacao: text(appointment?.status),
    tipo: {
      slug: text(type?.slug),
      nome: text(type?.name) ?? entry.nomeDoTipo,
    },
    local: { tipo: text(appointment?.location_kind) },
    lead_ids: leadIds,
    autor: text(entry.autor),
  };
}
