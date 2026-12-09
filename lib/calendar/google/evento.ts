
import { wallTimeInstant, firstInstantOfDay } from "./tempo";
import { eventDescription } from "@/lib/calendar/contexto-do-negocio";

export const ICAL_UID_SUFFIX = "deskcomm.app";

export const PREFIXO_PROPRIEDADE = "deskcomm";

const PROPERTY_VERSION = "1";


/** `calendar_appointments.status` (`01-ARQUITETURA.md` §2.2). */
export type AppointmentStatus = "pending" | "confirmed" | "cancelled" | "completed" | "no_show";

/** `calendar_appointments.location_kind` (`01-ARQUITETURA.md` §4). */
export type LocationKind = "in_person" | "phone" | "whatsapp" | "video_link" | "google_meet";

export interface AppointmentAttendee {
  email: string;
  nome?: string | null;
  organizador?: boolean;
  aguardandoResposta?: boolean;
}

export function appointmentAttendees(input: {
  contactEmail?: string | null;
  contactName?: string | null;
  guestEmail?: string | null;
  teamGuests?: readonly { email?: string | null; nome?: string | null }[] | null;
}): AppointmentAttendee[] {
  const out: AppointmentAttendee[] = [];
  const seen = new Set<string>();
  const enters = (email: string | null | undefined, name?: string | null) => {
    const clean = email?.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const p: AppointmentAttendee = { email: clean, aguardandoResposta: true };
    if (name?.trim()) p.nome = name.trim();
    out.push(p);
  };
  enters(input.contactEmail, input.contactName);
  enters(input.guestEmail);
  for (const member of input.teamGuests ?? []) enters(member.email, member.nome);
  return out;
}

export interface AppointmentForGoogle {
  id: string;
  organization_id: string;
  title: string;
  description?: string | null;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  status: AppointmentStatus;
  location_kind: LocationKind;
  location_details?: string | null;
  meeting_url?: string | null;
  meet_aberto?: boolean | null;
  participantes?: AppointmentAttendee[];
  convidados_da_equipe?: readonly { email: string; nome?: string | null }[] | null;
  convidados_equipe_ids?: readonly string[] | null;
  contexto_do_negocio?: string | null;
  google_ical_uid?: string | null;
}


export interface GoogleInstant {
  dateTime?: string | null;
  date?: string | null;
  timeZone?: string | null;
}

export interface GoogleAttendee {
  email?: string | null;
  displayName?: string | null;
  organizer?: boolean;
  responseStatus?: string | null;
  self?: boolean;
}

export interface GoogleEvent {
  conferenceData?: unknown;
  hangoutLink?: string | null;
  etag?: string | null;
  organizer?: GoogleAttendee | null;
  originalStartTime?: GoogleInstant | null;
  id?: string | null;
  status?: string | null;
  /** `default | outOfOffice | focusTime | workingLocation | birthday | fromGmail`. */
  eventType?: string | null;
  summary?: string | null;
  description?: string | null;
  location?: string | null;
  start?: GoogleInstant | null;
  end?: GoogleInstant | null;
  transparency?: string | null;
  iCalUID?: string | null;
  sequence?: number | null;
  recurrence?: string[] | null;
  recurringEventId?: string | null;
  updated?: string | null;
  attendees?: GoogleAttendee[] | null;
  reminders?: { useDefault?: boolean } | null;
  extendedProperties?: { private?: Record<string, string> | null } | null;
}

export interface GoogleEventBody {
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  status: "confirmed" | "tentative" | "cancelled";
  transparency: "opaque";
  reminders: { useDefault: true };
  attendees?: GoogleAttendee[];
  extendedProperties: { private: Record<string, string> };
}


const STATUS_TO_GOOGLE: Record<AppointmentStatus, "confirmed" | "tentative" | "cancelled"> = {
  pending: "tentative",
  confirmed: "confirmed",
  cancelled: "cancelled",
  completed: "confirmed",
  no_show: "confirmed",
};


function eventLocation(a: AppointmentForGoogle): string | undefined {
  const details = a.location_details?.trim() || "";
  switch (a.location_kind) {
    case "in_person":
      return details || undefined;
    case "phone":
      return details || undefined;
    case "whatsapp":
      return details ? `WhatsApp — ${details}` : "WhatsApp";
    case "video_link":
      return a.meeting_url?.trim() || details || undefined;
    case "google_meet":
      return (a.meet_aberto ? a.meeting_url?.trim() : "") || details || undefined;
  }
}

function validInstant(iso: string, field: string): Date {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`appointment with invalid ${field}: ${JSON.stringify(iso)}`);
  }
  return d;
}

export function privateProperties(a: {
  organization_id: string;
  id: string;
  convidados_equipe_ids?: readonly string[] | null;
}): Record<string, string> {
  return {
    [`${PREFIXO_PROPRIEDADE}_org`]: a.organization_id,
    [`${PREFIXO_PROPRIEDADE}_appointment`]: a.id,
    [`${PREFIXO_PROPRIEDADE}_v`]: PROPERTY_VERSION,
    ...(a.convidados_equipe_ids?.length
      ? { [`${PREFIXO_PROPRIEDADE}_guests`]: a.convidados_equipe_ids.join(",") }
      : {}),
  };
}

export function toGoogleEvent(a: AppointmentForGoogle): GoogleEventBody {
  const title = a.title?.trim();
  if (!title) throw new Error("appointment without a title: Google saves an unnamed event and nobody understands the calendar");

  const start = validInstant(a.starts_at, "starts_at");
  const end = validInstant(a.ends_at, "ends_at");
  if (end.getTime() < start.getTime()) {
    throw new Error(`appointment ending before it starts: ${a.starts_at} → ${a.ends_at}`);
  }
  const timezone = a.time_zone?.trim();
  if (!timezone) throw new Error("appointment without time_zone: the event would get the right time and the server's time zone");

  const participants = (a.participantes ?? []).map((p) => {
    const email = p.email?.trim();
    if (!email) {
      throw new Error("participant without email: Google refuses the whole event, not just the guest");
    }
    const guest: GoogleAttendee = {
      email,
      responseStatus: p.aguardandoResposta ? "needsAction" : "accepted",
    };
    if (p.nome?.trim()) guest.displayName = p.nome.trim();
    if (p.organizador) guest.organizer = true;
    return guest;
  });

  const body: GoogleEventBody = {
    summary: title,
    start: { dateTime: start.toISOString(), timeZone: timezone },
    end: { dateTime: end.toISOString(), timeZone: timezone },
    status: STATUS_TO_GOOGLE[a.status],
    transparency: "opaque",
    reminders: { useDefault: true },
    extendedProperties: {
      private: privateProperties(a),
    },
  };

  const description = eventDescription(a.description, a.contexto_do_negocio);
  if (description) body.description = description;
  const local = eventLocation(a);
  if (local) body.location = local;
  if (participants.length > 0) body.attendees = participants;

  return body;
}


export interface ParsedExternalEvent {
  external_event_id: string;
  title: string | null;
  /** ISO-8601 UTC. */
  starts_at: string;
  ends_at: string;
  is_all_day: boolean;
  status: "confirmed" | "tentative";
  transparency: "opaque" | "transparent";
  external_updated_at: string | null;
  ical_uid: string | null;
  sequence: number | null;
  ocupa: boolean;
}

export type RejectionReason =
  | "sem_id"
  | "sem_instante"
  | "instante_invalido"
  | "fuso_invalido"
  | "recorrencia_nao_expandida";

export type EventRead =
  | { tipo: "evento"; evento: ParsedExternalEvent }
  | { tipo: "cancelado"; externalEventId: string }
  | { tipo: "recusado"; motivo: RejectionReason; detalhe: string };

function refusal(reason: RejectionReason, detail: string): EventRead {
  return { tipo: "recusado", motivo: reason, detalhe: detail };
}

const WITH_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const DATE_ONLY_IN_WRONG_FIELD = /^\d{4}-\d{2}-\d{2}$/;
const DATE_AND_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/;

function fieldInstant(
  raw: string,
  eventTimezone: string | null | undefined,
  calendarTimezone: string,
): Date | null {
  const text = raw.trim();
  if (!text) return null;

  if (WITH_OFFSET.test(text)) {
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const timezone = eventTimezone?.trim() || calendarTimezone;
  if (DATE_ONLY_IN_WRONG_FIELD.test(text)) return firstInstantOfDay(text, timezone);

  const m = DATE_AND_TIME.exec(text);
  if (!m) return null;
  const [, year, month, day, time, minute, second] = m;
  if (!year || !month || !day || !time || !minute) return null;
  return wallTimeInstant(
    {
      ano: Number(year),
      mes: Number(month),
      dia: Number(day),
      hora: Number(time),
      minuto: Number(minute),
      segundo: second ? Number(second) : 0,
    },
    timezone,
  );
}

function ownerRefused(event: GoogleEvent): boolean {
  return (event.attendees ?? []).some(
    (p) => p?.self === true && (p.responseStatus ?? "").trim().toLowerCase() === "declined",
  );
}

export function fromGoogleEvent(
  event: GoogleEvent,
  options: { fusoDoCalendario: string },
): EventRead {
  const id = event.id?.trim();
  if (!id) return refusal("sem_id", "event without `id`: there's no way to match it to the stored row");

  const rawStatus = (event.status ?? "").trim().toLowerCase();
  if (rawStatus === "cancelled") return { tipo: "cancelado", externalEventId: id };

  const isSeriesMaster = (event.recurrence?.length ?? 0) > 0 && !event.recurringEventId;
  if (isSeriesMaster) {
    return refusal(
      "recorrencia_nao_expandida",
      "series master event: list with `singleEvents: true` to receive the instances",
    );
  }

  const start = event.start;
  const end = event.end;
  if (!start || !end) return refusal("sem_instante", "event without `start` or without `end`");

  const allDayDate = typeof start.date === "string" && !start.dateTime ? start.date : null;
  const allDay = allDayDate !== null;
  let startAt: Date | null;
  let endAt: Date | null;

  if (allDayDate !== null) {
    if (typeof end.date !== "string") {
      return refusal("instante_invalido", "all-day event with `start.date` and without `end.date`");
    }
    startAt = firstInstantOfDay(allDayDate, options.fusoDoCalendario);
    endAt = firstInstantOfDay(end.date, options.fusoDoCalendario);
    if (!startAt || !endAt) {
      const badTimezone = firstInstantOfDay("2000-01-01", options.fusoDoCalendario) === null;
      return badTimezone
        ? refusal("fuso_invalido", `unknown calendar time zone: ${JSON.stringify(options.fusoDoCalendario)}`)
        : refusal("instante_invalido", `unreadable all-day date: ${allDayDate} → ${end.date}`);
    }
  } else {
    if (!start.dateTime || !end.dateTime) {
      return refusal("sem_instante", "event without `dateTime` in `start` or `end`");
    }
    startAt = fieldInstant(start.dateTime, start.timeZone, options.fusoDoCalendario);
    endAt = fieldInstant(end.dateTime, end.timeZone, options.fusoDoCalendario);
    if (!startAt || !endAt) {
      const badTimezone = firstInstantOfDay("2000-01-01", options.fusoDoCalendario) === null;
      return badTimezone
        ? refusal("fuso_invalido", `unknown calendar time zone: ${JSON.stringify(options.fusoDoCalendario)}`)
        : refusal("instante_invalido", `unreadable dateTime: ${start.dateTime} → ${end.dateTime}`);
    }
  }

  if (endAt.getTime() < startAt.getTime()) {
    return refusal("instante_invalido", `end before start: ${startAt.toISOString()} → ${endAt.toISOString()}`);
  }

  const transparencyRaw = (event.transparency ?? "").trim().toLowerCase();
  const transparency = transparencyRaw === "transparent" ? "transparent" : "opaque";
  const status = rawStatus === "tentative" ? "tentative" : "confirmed";

  const isLocationMarker = (event.eventType ?? "").trim().toLowerCase() === "workinglocation";
  const occupies = transparency === "opaque" && !isLocationMarker && !ownerRefused(event);

  const updatedAt = event.updated ? new Date(event.updated) : null;

  return {
    tipo: "evento",
    evento: {
      external_event_id: id,
      title: event.summary?.trim() || null,
      starts_at: startAt.toISOString(),
      ends_at: endAt.toISOString(),
      is_all_day: allDay,
      status,
      transparency,
      external_updated_at:
        updatedAt && !Number.isNaN(updatedAt.getTime()) ? updatedAt.toISOString() : null,
      ical_uid: event.iCalUID?.trim() || null,
      sequence: typeof event.sequence === "number" ? event.sequence : null,
      ocupa: occupies,
    },
  };
}
