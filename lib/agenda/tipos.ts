
import type { ActivityType } from "@/lib/leads/activity-vocabulary";

export const APPOINTMENT_CATEGORIES = [
  "consulta",
  "procedimento",
  "retorno",
  "visita",
  "vistoria",
  "reuniao",
  "call",
  "orcamento",
  "demonstracao",
  "outro",
] as const;
export type AppointmentCategory = (typeof APPOINTMENT_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<AppointmentCategory, string> = {
  consulta: "Consultation",
  procedimento: "Procedure",
  retorno: "Follow-up",
  visita: "Visit",
  vistoria: "Inspection",
  reuniao: "Meeting",
  call: "Call",
  orcamento: "Budget",
  demonstracao: "Demo",
  outro: "Other",
};

export const APPOINTMENT_LOCATIONS = [
  "in_person",
  "phone",
  "whatsapp",
  "video_link",
  "google_meet",
] as const;
export type AppointmentLocation = (typeof APPOINTMENT_LOCATIONS)[number];

export const LOCATION_LABEL: Record<AppointmentLocation, string> = {
  in_person: "In person",
  phone: "Phone",
  whatsapp: "WhatsApp",
  video_link: "Video link",
  google_meet: "Google Meet",
};

export const REQUIRED_FIELD_BY_LOCATION: Record<AppointmentLocation, "endereco" | "url" | null> = {
  in_person: "endereco",
  phone: null,
  whatsapp: null,
  video_link: "url",
  google_meet: null,
};

export const APPOINTMENT_STATES = [
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
] as const;
export type AppointmentState = (typeof APPOINTMENT_STATES)[number];

export const STATUS_LABEL: Record<AppointmentState, string> = {
  pending: "Awaiting confirmation",
  confirmed: "Confirmed",
  cancelled: "Canceled",
  completed: "Completed",
  no_show: "Didn't show up",
};

export const STATUS_HOLDS_LEAD: Record<AppointmentState, boolean> = {
  pending: true,
  confirmed: true,
  cancelled: false,
  completed: false,
  no_show: false,
};

export const ACTIVE_STATUSES: readonly AppointmentState[] =
  APPOINTMENT_STATES.filter((s) => STATUS_HOLDS_LEAD[s]);

export const APPOINTMENT_AUTHORS = ["user", "ai", "system", "contact", "sync"] as const;
export type AppointmentAuthor = (typeof APPOINTMENT_AUTHORS)[number];

export const AUTHOR_LABEL: Record<AppointmentAuthor, string> = {
  user: "Booked by the team",
  ai: "Booked by the AI agent",
  system: "Booked by the system",
  contact: "Booked by the customer",
  sync: "Came from the connected calendar",
};

export const APPOINTMENT_ORIGINS = ["ui", "mcp", "google_sync", "public_page"] as const;
export type AppointmentOrigin = (typeof APPOINTMENT_ORIGINS)[number];

export const CONNECTION_STATUSES = [
  "connecting",
  "healthy",
  "token_expired",
  "scope_missing",
  "disconnected",
  "rate_limited",
  "error",
] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const CONNECTION_STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  healthy: "Connected",
  token_expired: "Reconnect your calendar",
  scope_missing: "Calendar permission missing",
  disconnected: "Desconectada",
  rate_limited: "Google asked to wait",
  error: "With error",
};

export const CONNECTION_COUNTS_AS_BUSY: Record<ConnectionStatus, boolean> = {
  connecting: false,
  healthy: true,
  rate_limited: true,
  token_expired: true,
  scope_missing: true,
  disconnected: false,
  error: true,
};

export const CONNECTIONS_EXCLUDED_FROM_BUSY_TIME: readonly ConnectionStatus[] =
  CONNECTION_STATUSES.filter((s) => !CONNECTION_COUNTS_AS_BUSY[s]);

export const CALENDAR_PROVIDERS = ["google_calendar"] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];

export const PROVEDOR_GOOGLE: CalendarProvider = "google_calendar";

export const EXTERNAL_TRANSPARENCIES = ["opaque", "transparent"] as const;
export type ExternalTransparency = (typeof EXTERNAL_TRANSPARENCIES)[number];

export const EXTERNAL_STATUSES = ["confirmed", "tentative", "cancelled"] as const;
export type ExternalStatus = (typeof EXTERNAL_STATUSES)[number];

export const ALVO_DE_VINCULO_DO_AGENDAMENTO = "appointment" as const;
export const VINCULO_DE_AGENDAMENTO = "scheduled" as const;

export const ENTIDADE_DO_AGENDAMENTO = "calendar_appointment" as const;

export const GENERIC_TYPE_NAME = "Appointment" as const;

export const CALENDAR_ACTIVITIES = [
  "appointment_scheduled",
  "appointment_rescheduled",
  "appointment_cancelled",
  "appointment_completed",
  "appointment_no_show",
] as const satisfies readonly ActivityType[];
export type CalendarActivity = (typeof CALENDAR_ACTIVITIES)[number];


export const CALENDAR_TRACKS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type CalendarTrack = (typeof CALENDAR_TRACKS)[number];

export function defaultMemberTrack(userId: string): CalendarTrack {
  let sum = 0;
  for (let i = 0; i < userId.length; i += 1) {
    sum = (sum * 31 + userId.charCodeAt(i)) % 1_000_003;
  }
  const trail = CALENDAR_TRACKS[sum % CALENDAR_TRACKS.length];
  return trail ?? CALENDAR_TRACKS[0];
}

export function teamTracks(userIds: readonly string[]): Map<string, CalendarTrack> {
  const result = new Map<string, CalendarTrack>();
  const occupied = new Set<CalendarTrack>();
  for (const id of [...userIds].sort()) {
    if (result.has(id)) continue;
    const start = CALENDAR_TRACKS.indexOf(defaultMemberTrack(id));
    let chosen = defaultMemberTrack(id);
    for (let step = 0; step < CALENDAR_TRACKS.length; step += 1) {
      const candidate = CALENDAR_TRACKS[(start + step) % CALENDAR_TRACKS.length];
      if (candidate !== undefined && !occupied.has(candidate)) {
        chosen = candidate;
        break;
      }
    }
    occupied.add(chosen);
    result.set(id, chosen);
  }
  return result;
}
