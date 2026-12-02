
export interface RecorteDoCompromisso {
  starts_at?: unknown;
  ends_at?: unknown;
  status?: unknown;
  location_kind?: unknown;
  event_type_id?: unknown;
}

export interface TipoDoAtendimento {
  slug?: unknown;
  name?: unknown;
}

export interface EntradaDoAviso {
  appointmentId: string;
  contactId: string | null;
  transicao: string;
  fuso: string;
  nomeDoTipo: string;
  compromisso?: RecorteDoCompromisso | null;
  tipo?: TipoDoAtendimento | null;
  leadIds?: string[];
  autor?: string | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

const isoDate = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function payloadDoAviso(entry: EntradaDoAviso): Record<string, unknown> {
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
