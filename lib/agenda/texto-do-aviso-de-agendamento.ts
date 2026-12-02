import { primeiroNome } from "@/lib/escalacao/texto-do-aviso";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import type { EventoDoAvisoDeAgendamento } from "./vocabulario-do-aviso-de-agendamento";

export type OrigemDoAgendamento = "ai" | "user" | "google" | "contact" | "system";

const ORIGIN_LABEL: Record<OrigemDoAgendamento, string> = {
  ai: "AI",
  user: "Team",
  google: "Google Calendar",
  contact: "Client",
  system: "System",
};

export function origemDoAutor(author: unknown): OrigemDoAgendamento {
  return typeof author === "string" && author in ORIGIN_LABEL
    ? (author as OrigemDoAgendamento)
    : "system";
}

const EVENT_TITLE: Record<EventoDoAvisoDeAgendamento, string> = {
  "appointment.created": "new appointment",
  "appointment.rescheduled": "appointment rescheduled",
  "appointment.cancelled": "appointment canceled",
};

const EVENT_ICON: Record<EventoDoAvisoDeAgendamento, string> = {
  "appointment.created": "📅",
  "appointment.rescheduled": "🔁",
  "appointment.cancelled": "❌",
};

function languageLocale(language: Idioma): string {
  return language === "en" ? "en" : language;
}

export function diaEHora(instant: Date, timezone: string, language: Idioma): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  };
  try {
    return new Intl.DateTimeFormat(languageLocale(language), { ...options, timeZone: timezone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat(languageLocale(language), { ...options, timeZone: "UTC" }).format(instant);
  }
}

export function soAHora(instant: Date, timezone: string, language: Idioma): string {
  const options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };
  try {
    return new Intl.DateTimeFormat(languageLocale(language), { ...options, timeZone: timezone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat(languageLocale(language), { ...options, timeZone: "UTC" }).format(instant);
  }
}

export function soODia(instant: Date, timezone: string, language: Idioma): string {
  const options: Intl.DateTimeFormatOptions = { weekday: "short", day: "2-digit", month: "2-digit" };
  try {
    return new Intl.DateTimeFormat(languageLocale(language), { ...options, timeZone: timezone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat(languageLocale(language), { ...options, timeZone: "UTC" }).format(instant);
  }
}

function short(v: string | null | undefined, limit = 60): string | null {
  if (typeof v !== "string") return null;
  const clean = v.replace(/\s+/g, " ").trim();
  if (clean === "") return null;
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

export interface AvisoDeAgendamento {
  marca: string;
  idioma: Idioma;
  evento: EventoDoAvisoDeAgendamento;
  cliente: string | null;
  servico: string | null;
  inicio: Date;
  /** `organizations.timezone`. */
  fuso: string;
  profissional: string | null;
  origem: OrigemDoAgendamento;
}

export function montarAvisoDeAgendamento(notice: AvisoDeAgendamento): string {
  const t = (text: string): string => traduzir(text, notice.idioma);
  const rows = [
    `${EVENT_ICON[notice.evento]} ${notice.marca}: ${t(EVENT_TITLE[notice.evento])}`,
    "",
  ];
  const customer = primeiroNome(notice.cliente);
  if (customer) rows.push(`${t("Client")}: ${customer}`);
  const service = short(notice.servico);
  if (service) rows.push(`${t("Service")}: ${service}`);
  rows.push(`${t("When")}: ${diaEHora(notice.inicio, notice.fuso, notice.idioma)}`);
  const professional = primeiroNome(notice.profissional);
  if (professional) rows.push(`${t("Professional")}: ${professional}`);
  rows.push(`${t("Source")}: ${t(ORIGIN_LABEL[notice.origem])}`);
  return rows.join("\n");
}

export interface LinhaDoResumo {
  inicio: Date;
  cliente: string | null;
  servico: string | null;
  profissional: string | null;
}

export interface MudancaDaNoite {
  evento: EventoDoAvisoDeAgendamento;
  inicio: Date;
  cliente: string | null;
}

export interface ResumoDoDia {
  marca: string;
  idioma: Idioma;
  fuso: string;
  dia: Date;
  agenda: LinhaDoResumo[];
  daNoite: MudancaDaNoite[];
}

export function montarResumoDoDia(summary: ResumoDoDia): string {
  const t = (text: string): string => traduzir(text, summary.idioma);
  const rows = [
    `☀️ ${summary.marca}: ${t("today's schedule")} (${soODia(summary.dia, summary.fuso, summary.idioma)})`,
    "",
  ];

  const calendar = [...summary.agenda].sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
  if (calendar.length === 0) {
    rows.push(t("No appointments for today."));
  } else {
    for (const row of calendar) {
      const parts = [soAHora(row.inicio, summary.fuso, summary.idioma)];
      const customer = primeiroNome(row.cliente);
      if (customer) parts.push(customer);
      const service = short(row.servico, 40);
      if (service) parts.push(service);
      const professional = primeiroNome(row.profissional);
      if (professional) parts.push(`${t("with")} ${professional}`);
      rows.push(parts.join(" · "));
    }
  }
  rows.push("", `${t("Total")}: ${calendar.length}`);

  if (summary.daNoite.length > 0) {
    rows.push("", t("Overnight (10 p.m. to 7 a.m.):"));
    const atNight = [...summary.daNoite].sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
    for (const m of atNight) {
      const parts = [t(EVENT_TITLE[m.evento]), diaEHora(m.inicio, summary.fuso, summary.idioma)];
      const customer = primeiroNome(m.cliente);
      if (customer) parts.push(customer);
      rows.push(`• ${parts.join(" · ")}`);
    }
  }
  return rows.join("\n");
}

export function montarTesteDoAvisoDeAgendamento(entry: { marca: string; idioma: Idioma }): string {
  const t = (text: string): string => traduzir(text, entry.idioma);
  return [
    `📅 ${entry.marca}: ${t("appointment alert test")}`,
    "",
    t("If this message arrived, appointment alerts are set up and working."),
    "",
    t(
      "When an appointment is booked, rescheduled or canceled, the customer's first name, the service, the day and time, who's serving and where it came from arrive here. At 7 a.m. the day's summary arrives.",
    ),
  ].join("\n");
}

export interface LembreteAoDono {
  marca: string;
  idioma: Idioma;
  cliente: string | null;
  servico: string | null;
  inicio: Date;
  fuso: string;
  degrauMin: number;
  link: string | null;
  linkPendente: boolean;
}

function noticeLocal(stepMin: number, t: (text: string) => string): string {
  if (stepMin % 1440 === 0) {
    const days = stepMin / 1440;
    return days === 1 ? t("in 1 day") : t("in {n} days").replace("{n}", String(days));
  }
  if (stepMin % 60 === 0) {
    const hours = stepMin / 60;
    return hours === 1 ? t("in 1 hour") : t("in {n} hours").replace("{n}", String(hours));
  }
  return t("in {n} minutes").replace("{n}", String(stepMin));
}

export function montarLembreteAoDono(l: LembreteAoDono): string {
  const t = (text: string): string => traduzir(text, l.idioma);
  const rows = [`⏰ ${l.marca}: ${t("appointment reminder")} ${noticeLocal(l.degrauMin, t)}`, ""];
  const customer = primeiroNome(l.cliente);
  if (customer) rows.push(`${t("Client")}: ${customer}`);
  const service = short(l.servico);
  if (service) rows.push(`${t("Service")}: ${service}`);
  rows.push(`${t("When")}: ${diaEHora(l.inicio, l.fuso, l.idioma)}`);
  if (l.link) rows.push(`${t("Meeting link:")} ${l.link}`);
  else if (l.linkPendente) rows.push(t("The Google Meet link is still being created; it appears in the event on your Google Calendar."));
  return rows.join("\n");
}
