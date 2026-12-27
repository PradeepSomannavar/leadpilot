/** workers/voice-agent/voice-calendar.ts */

import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import { auditMcpToolCall } from "@/lib/mcp/audit";
import type { McpContext } from "@/lib/mcp/types";
import {
  crmBookAppointment,
  crmFindFreeSlots,
  crmListAppointments,
  crmListEventTypes,
  crmRescheduleAppointment,
} from "@/lib/mcp/tools/appointment";


const DAYS_FRONT_PATTERN = 7;

const OPTIONS_SPOKEN = 3;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const DAYS_FALADOS: Readonly<Record<string, string>> = {
  domingo: "Sunday",
  "segunda-feira": "Monday",
  "terça-feira": "Tuesday",
  "quarta-feira": "Wednesday",
  "quinta-feira": "Thursday",
  "sexta-feira": "Friday",
  sábado: "Saturday",
};





export interface TimeSlotArgs {
  tipo: string;
  dia?: string;
  dias_a_frente?: number;
}

export interface AppointmentArgs {
  dia?: string;
}

export interface PreparationArgs {
  tipo: string;
  hora: string;
  dia?: string;
  dias_a_frente?: number;
  remarcar?: boolean;
}

export interface VoicePreparation {
  operacao: "marcar" | "remarcar";

  args: Record<string, unknown>;

  resumo: string;
}

export interface VoiceRejection {
  recusa: string;
}

export interface VoiceCalendar {
  listarTipos(): Promise<string>;
  horariosLivres(args: TimeSlotArgs): Promise<string>;
  listarCompromissos(args: AppointmentArgs): Promise<string>;
  preparar(args: PreparationArgs): Promise<VoicePreparation | VoiceRejection>;
  executar(operation: VoicePreparation["operacao"], args: Record<string, unknown>): Promise<string>;
}

export interface VoiceCalendarContext {
  supabase: SupabaseClient;

  organizationId: string;
  callId: string;

  agentId: string;

  contactId: string | null;
}




export function speakDateTime(when: string): string {
  const m = /^(\S+) (\d{2})\/(\d{2}) às (\d{2}):(\d{2})$/.exec(when.trim());
  if (!m) return when.trim();
  const [, dayOfWeek = "", day, month, hour, minute] = m;
  const monthSpoken = MONTHS[Number(month) - 1];
  if (!monthSpoken) return when.trim();
  const hourFalada = `${Number(hour) % 12 || 12}${minute === "00" ? "" : `:${minute}`} ${Number(hour) < 12 ? "AM" : "PM"}`;
  return `${DAYS_FALADOS[dayOfWeek] ?? dayOfWeek}, ${monthSpoken} ${Number(day)}, at ${hourFalada}`;
}


function hourDoWhen(when: string): string {
  const brand = when.lastIndexOf(" às ");
  return brand === -1 ? "" : when.slice(brand + 4).trim();
}


export function normalizeTime(text: string): string | null {
  const raw = text.trim().toLowerCase().replace(/h/g, ":").replace(/:$/, "");
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(raw);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2] ?? "00");
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}


function twoPhrases(text: string): string {
  const phrases = text
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((f) => f.length > 0);
  return phrases.slice(0, 2).join(" ");
}


function joinSpoken(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)!}`;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function listOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}



interface TypeSpoken {
  slug: string;
  nome: string;
  duracao_minutos?: number;
}

interface ScheduleSpoken {
  inicio: string;
  quando: string;
}

interface CommitmentSpoken {
  id: string;
  titulo?: string;
  inicio: string;
  quando: string;
  situacao?: string;
  tipo?: { slug: string; nome: string } | null;
}

interface PayloadOfTimes {
  horarios?: ScheduleSpoken[];
  motivo?: string;
  mensagem?: string;
  publicou_horarios?: boolean;
}



export function buildVoiceCalendar(entry: VoiceCalendarContext): VoiceCalendar {

  function contextOfTool(): McpContext {
    return {
      organizationId: entry.organizationId,
      role: "ai_operator",


      actor: {
        type: "ai_agent",
        id: entry.agentId,
        agent_id: entry.agentId,
        role: "ai_operator",
      },


      apiTokenId: "",


      requestId: entry.callId,
      supabase: entry.supabase,
      ...(entry.contactId ? { contatoDoTurno: entry.contactId } : {}),
    };
  }


  let typesOfOrg: TypeSpoken[] | null = null;

  async function types(): Promise<TypeSpoken[]> {
    if (typesOfOrg !== null) return typesOfOrg;
    const r = (await crmListEventTypes.handler({}, contextOfTool())) as {
      tipos?: TypeSpoken[];
    };
    typesOfOrg = listOf<TypeSpoken>(r.tipos);
    return typesOfOrg;
  }

  async function nameDoType(slug: string): Promise<string> {
    const find = (await types()).find((t) => t.slug === slug);
    return find?.nome ?? "";
  }

  async function timesFreeDoPeriod(
    type: string,
    args: { dia?: string; dias_a_frente?: number },
  ): Promise<PayloadOfTimes> {
    return (await crmFindFreeSlots.handler(
      {
        event_type_slug: type,


        ...(args.dia ? { dia: args.dia } : { dias_a_frente: args.dias_a_frente ?? DAYS_FRONT_PATTERN }),
      },
      contextOfTool(),
    )) as PayloadOfTimes;
  }


  function alternativesSpoken(payload: PayloadOfTimes, hourRequested?: string): string {
    const options = listOf<ScheduleSpoken>(payload.horarios)
      .filter((h) => hourRequested === undefined || hourDoWhen(h.quando) !== hourRequested)
      .slice(0, 2)
      .map((h) => speakDateTime(h.quando));
    if (options.length === 0) return "";
    return ` I have ${joinSpoken(options)}.`;
  }

  async function appointmentsFuturos(): Promise<CommitmentSpoken[]> {
    const r = (await crmListAppointments.handler(
      { limite: 20 },
      contextOfTool(),
    )) as { compromissos?: CommitmentSpoken[]; mensagem?: string };
    const now = Date.now();
    return listOf<CommitmentSpoken>(r.compromissos)
      .filter((c) => {
        if (c.situacao !== "confirmed" && c.situacao !== "pending") return false;
        const start = new Date(c.inicio).getTime();
        return Number.isFinite(start) && start > now;
      })
      .sort((a, b) => new Date(a.inicio).getTime() - new Date(b.inicio).getTime());
  }

  return {
    async listarTipos() {
      const r = (await crmListEventTypes.handler({}, contextOfTool())) as {
        tipos?: TypeSpoken[];
        mensagem?: string;
      };
      const list = listOf<TypeSpoken>(r.tipos);
      if (list.length === 0) {
        return twoPhrases(
          textOf(r.mensagem) ||
            "I couldn't find the services registered at this company. Someone from the team will confirm.",
        );
      }
      const falados = list
        .slice(0, OPTIONS_SPOKEN)
        .map((t) =>
          t.duracao_minutos
            ? `${t.nome}, ${t.duracao_minutos} ${t.duracao_minutos === 1 ? "minute" : "minutes"}`
            : t.nome,
        );
      return twoPhrases(`The services are: ${joinSpoken(falados)}. Which one do you want?`);
    },

    async horariosLivres(args) {
      const type = textOf(args.tipo);
      if (type === "") return "I need to know which service you want before looking at the calendar.";
      const payload = await timesFreeDoPeriod(type, args);
      const times = listOf<ScheduleSpoken>(payload.horarios);
      if (times.length === 0) {
        if (payload.publicou_horarios === false) {
          return "The agent hasn't published their hours yet. Someone from the team will confirm.";
        }
        return twoPhrases(
          textOf(payload.mensagem) ||
            "I didn't find a free time in that period. Want me to look at another day?",
        );
      }
      const falados = times.slice(0, OPTIONS_SPOKEN).map((h) => speakDateTime(h.quando));
      return twoPhrases(`I have ${joinSpoken(falados)}. Which one works for you?`);
    },

    async listarCompromissos(args) {
      const r = (await crmListAppointments.handler(
        { limite: 20, ...(args.dia ? { dia: args.dia } : {}) },
        contextOfTool(),
      )) as { compromissos?: CommitmentSpoken[]; mensagem?: string };
      const list = listOf<CommitmentSpoken>(r.compromissos).filter(
        (c) => c.situacao !== "cancelled",
      );
      if (list.length === 0) {
        return twoPhrases(
          textOf(r.mensagem) || "I didn't find any appointment booked under your name.",
        );
      }
      const first = list[0]!;
      const name = first.titulo || first.tipo?.nome || "an appointment";
      if (list.length === 1) {
        return twoPhrases(`You have ${name} on ${speakDateTime(first.quando)}.`);
      }
      return twoPhrases(
        `You have ${name} on ${speakDateTime(first.quando)}, and ${list.length - 1} more. Do you want to reschedule any of them?`,
      );
    },

    async preparar(args) {
      if (!entry.contactId) {
        return {
          recusa:
            "I can't book through this call because I didn't identify your profile. Someone from the team will confirm with you.",
        };
      }
      const hour = normalizeTime(textOf(args.hora));
      if (hour === null) {
        return { recusa: "I didn't catch the time — can you repeat what time you prefer?" };
      }

      if (args.remarcar === true) {
        const futuros = await appointmentsFuturos();
        const current = futuros[0];
        if (!current) {
          return { recusa: "I didn't find an appointment booked under your name. Do you want to book a new one?" };
        }


        if (futuros.length > 1) {
          return {
            recusa:
              "You have more than one appointment booked, and through this call I can only reschedule when there's one. Someone from the team will confirm with you which one to change.",
          };
        }
        const typeCommitment = current.tipo?.slug ?? "";
        if (typeCommitment === "") {
          return {
            recusa:
              "I couldn't identify the type of your appointment to find another time. Someone from the team will confirm.",
          };
        }
        const payload = await timesFreeDoPeriod(typeCommitment, args);
        const times = listOf<ScheduleSpoken>(payload.horarios);
        const chosen = times.find((h) => hourDoWhen(h.quando) === hour);
        if (!chosen) {
          const alternatives = alternativesSpoken(payload, hour);
          return {
            recusa: twoPhrases(
              alternatives === ""
                ? "There's no opening at that time. Want me to look at another day?"
                : `There's no opening at that time.${alternatives}`,
            ),
          };
        }
        const name = current.tipo?.nome || (await nameDoType(typeCommitment)) || "your appointment";
        return {
          operacao: "remarcar",

          args: { appointment_id: current.id, new_starts_at: chosen.inicio },
          resumo: twoPhrases(
            `Reschedule ${name}, from ${speakDateTime(current.quando)} to ${speakDateTime(chosen.quando)}.`,
          ),
        };
      }

      const type = textOf(args.tipo);
      if (type === "") {
        return { recusa: "I need to know which service you want to book." };
      }
      const payload = await timesFreeDoPeriod(type, args);
      const times = listOf<ScheduleSpoken>(payload.horarios);
      const chosen = times.find((h) => hourDoWhen(h.quando) === hour);
      if (!chosen) {
        const alternatives = alternativesSpoken(payload, hour);
        return {
          recusa: twoPhrases(
            alternatives === ""
              ? "There's no opening at that time. Want me to look at another day?"
              : `There's no opening at that time.${alternatives}`,
          ),
        };
      }
      const name = (await nameDoType(type)) || type;
      return {
        operacao: "marcar",
        args: { event_type_slug: type, starts_at: chosen.inicio },
        resumo: twoPhrases(`${name}, ${speakDateTime(chosen.quando)}.`),
      };
    },

    async executar(operation, args) {
      if (operation === "marcar") {
        if (!entry.contactId) {
          return "I can't book through this call. Someone from the team will confirm with you.";
        }


        const read = z.object(crmBookAppointment.inputSchema).safeParse({
          ...args,
          contact_id: entry.contactId,
        });
        if (!read.success) {
          return "I couldn't complete the booking. Someone from the team will confirm with you.";
        }
        const r = (await writeAuditada(crmBookAppointment, read.data, "marcado")) as {
          marcado?: boolean;
          compromisso?: { quando?: string; title?: string };
          aguarda_confirmacao?: boolean;
          mensagem?: string;
          motivo?: string;
        };
        const when = textOf(r.compromisso?.quando);
        if (r.marcado === false || when === "") {
          return await refusalOfWrite(r, args, operation);
        }
        if (r.aguarda_confirmacao === true) {
          return twoPhrases(
            `I set aside ${speakDateTime(when)} for you. The time is reserved and the team will confirm.`,
          );
        }
        return twoPhrases(`Done: I booked ${speakDateTime(when)}.`);
      }

      const read = z.object(crmRescheduleAppointment.inputSchema).safeParse(args);
      if (!read.success) {
        return "I couldn't complete the rescheduling. Someone from the team will confirm with you.";
      }
      const r = (await writeAuditada(crmRescheduleAppointment, read.data, "remarcado")) as {
        remarcado?: boolean;
        compromisso?: { quando?: string };
        mensagem?: string;
        motivo?: string;
      };
      const when = textOf(r.compromisso?.quando);
      if (r.remarcado === false || when === "") {
        return await refusalOfWrite(r, args, operation);
      }
      return twoPhrases(`Done: I rescheduled it to ${speakDateTime(when)}.`);
    },
  };





  async function writeAuditada<I>(
    def: { name: string; handler: (input: I, ctx: McpContext) => Promise<unknown> },
    input: I,
    keyDoEffect: "marcado" | "remarcado",
  ): Promise<unknown> {
    const ctx = contextOfTool();
    const start = Date.now();
    const trace = { ctx, toolName: def.name, args: input as Record<string, unknown>, chamadaDeVoz: entry.callId };
    try {
      const r = (await def.handler(input, ctx)) as Record<string, unknown>;
      const reason = textOf(r[keyDoEffect] === false ? r.motivo : undefined);
      void auditMcpToolCall({
        ...trace,
        durationMs: Date.now() - start,
        success: r[keyDoEffect] !== false,
        ...(r[keyDoEffect] === false ? { desfecho: "recusa" as const, ...(reason ? { motivo: reason } : {}) } : {}),
      });
      return r;
    } catch (err) {
      void auditMcpToolCall({
        ...trace,
        durationMs: Date.now() - start,
        success: false,
        errorMessage: err instanceof Error ? err.message : "unknown_error",
      });
      throw err;
    }
  }





  async function refusalOfWrite(
    r: { mensagem?: string; motivo?: string },
    args: Record<string, unknown>,
    operation: VoicePreparation["operacao"],
  ): Promise<string> {
    const reason = textOf(r.motivo);
    const shockOfSchedule =
      reason === "calendar_slot_unavailable" || reason === "calendar_outside_working_hours";
    if (shockOfSchedule) {
      const type =
        operation === "marcar"
          ? textOf(args.event_type_slug)
          : (await appointmentsFuturos())[0]?.tipo?.slug ?? "";
      if (type !== "") {
        const payload = await timesFreeDoPeriod(type, {});
        const alternatives = alternativesSpoken(payload);
        if (alternatives !== "") return twoPhrases(`I couldn't confirm that time.${alternatives}`);
      }
    }
    return twoPhrases(
      textOf(r.mensagem) || "I couldn't complete the booking. Someone from the team will confirm.",
    );
  }
}
