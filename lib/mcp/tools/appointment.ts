import { z } from "zod";

import {
  organizationAvailableSlots,
  typeIdBySlug,
  listAppointments,
  listServiceTypes,
  MAX_DAYS,
} from "@/lib/calendar/query";
import { locationLabel } from "@/lib/calendar/locais";
import { localDayISO } from "@/lib/calendar/time-zone";
import { localLabel } from "@/lib/time/now";
import {
  updateAppointmentHandler,
  cancelAppointmentHandler,
  bookAppointmentHandler,
} from "@/app/api/v1/calendar/appointments/_handler";
import { ApiError } from "@/lib/api/types";
import { APPOINTMENT_STATES } from "@/lib/calendar/types";
import { dealContact } from "@/lib/operations/message-templates";
import type { McpContext, McpToolDefinition } from "@/lib/mcp/types";
import { agentNamesWith } from "@/lib/users/attendant-name";

const DEFAULT_DAYS = 14;

const HOURS_DEFAULT = 24;
const HOURS_MAX = 50;

function spreadByDay(
  slots: readonly { inicio: Date; fim: Date }[],
  timezone: string,
  limit: number,
): { inicio: Date; fim: Date }[] {
  const byDay = new Map<string, { inicio: Date; fim: Date }[]>();
  for (const s of slots) {
    const day = localLabel(s.inicio, timezone).slice(0, 20);
    const list = byDay.get(day);
    if (list) list.push(s);
    else byDay.set(day, [s]);
  }
  const chosen: { inicio: Date; fim: Date }[] = [];
  for (let run = 0; chosen.length < limit; run += 1) {
    let foundAny = false;
    for (const list of byDay.values()) {
      const s = list[run];
      if (s === undefined) continue;
      foundAny = true;
      chosen.push(s);
      if (chosen.length >= limit) break;
    }
    if (!foundAny) break;
  }
  return chosen.sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
}

const typesShape = {};

export const crmListEventTypes: McpToolDefinition<typeof typesShape> = {
  name: "crm_list_event_types",
  description:
    "Lists what this organization offers — the types of service that can be booked, how long each one lasts and how it's done. CALL IT BEFORE offering a time or booking anything: `crm_find_free_slots` and `crm_book_appointment` require `event_type_slug`, and it has to be a `slug` that came back from here. NEVER make up a slug or translate what the person said on your own: they say 'botox' and the service may be called something else — you're the one who makes the connection, looking at this list. An empty list means nobody registered what the organization offers: don't make up a service, say someone from the team will confirm. `precisa_confirmacao: true` changes what you say after booking — the time is reserved WAITING for the person to confirm, not confirmed.",
  inputSchema: typesShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (_input, ctx) => {
    const r = await listServiceTypes(ctx.supabase, ctx.organizationId);
    if (!r.ok) {
      return { tipos: [], motivo: r.codigo, mensagem: r.motivoParaCliente };
    }
    return {
      tipos: r.tipos.map((t) => ({
        slug: t.slug,
        nome: t.nome,
        descricao: t.descricao,
        duracao_minutos: t.duracaoMin,
        onde: locationLabel(t.localKind, t.localDetalhes) ?? null,
        preco_padrao_cents: t.precoPadraoCents ?? null,
        precisa_confirmacao: t.precisaConfirmacao,
        ...(t.servico ? { servico: t.servico } : {}),
      })),
    };
  },
};

const hoursFreeShape = {
  event_type_slug: z
    .string()
    .min(1)
    .describe("the readable identifier of the service type (e.g.: 'initial-consultation')"),
  dias_a_frente: z
    .number()
    .int()
    .min(1)
    .max(MAX_DAYS)
    .optional()
    .describe(
      `how many days to look from now (default ${DEFAULT_DAYS}). Use THIS field if you don't know today's date. If 'dia' is also provided, the period starts on 'dia' and covers THIS number of days.`,
    ),
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dia deve estar em YYYY-MM-DD")
    .optional()
    .describe(
      "calendar day requested by the customer, in YYYY-MM-DD. Use it for a specific date; the server applies the calendar's time zone. On its own, it narrows the response to that day; together with 'dias_a_frente', it's the FIRST day of the period.",
    ),
  owner_user_id: z.string().uuid().optional(),
  limite: z
    .number()
    .int()
    .min(1)
    .max(HOURS_MAX)
    .optional()
    .describe(`maximum number of time slots (default ${HOURS_DEFAULT})`),
};

type QueryOk = Extract<Awaited<ReturnType<typeof organizationAvailableSlots>>, { ok: true }>;

function rangeBroadOfDay(day: string): { de: Date; ate: Date } {
  const startOfDayUtc = new Date(`${day}T00:00:00.000Z`);
  return {
    de: new Date(startOfDayUtc.getTime() - 14 * 60 * 60 * 1000),
    ate: new Date(startOfDayUtc.getTime() + 38 * 60 * 60 * 1000),
  };
}

function timeLocalOfLabel(label: string): string {
  const brand = label.lastIndexOf(" às ");
  return brand === -1 ? "" : label.slice(brand + 4);
}

function normalizeTime(time: string): string {
  const [h = "", m = ""] = time.split(":");
  return `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
}

function payloadOfHours(
  query: QueryOk,
  slotsOfPeriod: QueryOk["slots"],
  limitLocal: number,
) {
  const chosen = spreadByDay(slotsOfPeriod, query.fusoDaRegra, limitLocal);
  return {
    horarios: chosen.map((s) => ({
      inicio: s.inicio.toISOString(),
      fim: s.fim.toISOString(),
      quando: localLabel(s.inicio, query.fusoDaRegra),
    })),
    total_de_horarios: slotsOfPeriod.length,
    ha_mais: slotsOfPeriod.length > chosen.length,
    fuso_da_regra: query.fusoDaRegra,
    publicou_horarios: query.publicouHorarios,
    fuso_suposto: query.fusoSuposto,
    fontes_defasadas: query.fontesDefasadas,
    agenda_externa_nunca_lida: query.agendaExternaNuncaLida,
    ...(query.servico ? { servico: { modo: query.servico.booking_mode, revisao: query.servico.revision,
      horarios: query.servico.availability.map((a) => ({ inicio: a.starts_at, fim: a.ends_at, disponivel: a.available,
        motivo: a.reason, capacidade: a.capacity_limit, vagas: a.remaining_capacity, duracao_minutos: a.duration_minutes,
        cobertura_verificada: a.coverage_verified })), reserva: "nao_executada" } } : {}),
  };
}

function withCaveatOfCalendarNeverRead(result: unknown): string {
  const original = String((result as { mensagem?: unknown } | null)?.mensagem ?? "").trim();
  const caveat =
    "This agent's external calendar has never been synced, so there may be appointments that don't show up here. Say you set the time aside and the team will confirm — don't claim it's confirmed.";
  return original.length > 0 ? `${original} ${caveat}` : caveat;
}

export const crmFindFreeSlots: McpToolDefinition<typeof hoursFreeShape> = {
  name: "crm_find_free_slots",
  description:
    "Shows the free time slots for a service type, already taking into account the agent's working hours, days off, what they already have booked and their external calendar. Use it BEFORE offering a time to the customer: offering a time that doesn't exist and then going back on it is worse than taking a moment longer to reply. Each slot comes in two formats: `inicio` is the instant you COPY into `starts_at` of `crm_book_appointment`, without rewriting; `quando` is already in the calendar's local time and is what you say to the person. The list is cut at `limite` and spread across the period: `total_de_horarios` says how many exist and `ha_mais` warns that some were left out — a cut list is NOT a full calendar. WHEN: provide `dias_a_frente` (from now — e.g.: 7 for the next week). For a date the customer named, use `dia` in YYYY-MM-DD; the server applies the calendar's time zone. If you send BOTH, the period starts on `dia` and goes `dias_a_frente` days — `dia` narrows to a single day only when it comes alone. NEVER build a UTC range on your own. An empty list is NOT an error and does NOT mean the calendar is full: read `publicou_horarios`. If it's false, the agent hasn't published their hours yet — don't make up times and don't say it's fully booked; say someone from the team will confirm. If `fuso_suposto` is true, the calendar's time zone wasn't chosen by anyone, it came from the default: offer the time asking for confirmation instead of stating it. RESCHEDULING — the customer ALREADY has an appointment and asks for another day or time: first find it with `crm_list_appointments` (without `dia` for this conversation) and, with the free slot from here, close with the action question — \"I'll move your [service] to [day] at [time] — shall I apply it?\" — never \"do you want to confirm?\": asking again turns the next turn into an attendance confirmation. When they accept, MOVE it in the SAME reply with `crm_reschedule_appointment` (id from step 1 + `inicio` copied from here) BEFORE talking to them — offering the time again leaves the calendar on the old day.",
  inputSchema: hoursFreeShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const now = new Date();

    const DAY_MS = 86_400_000;
    const withPeriod = input.dias_a_frente !== undefined;
    const window = input.dia === undefined ? null : rangeBroadOfDay(input.dia);
    let from = now;
    let until = new Date(now.getTime() + (input.dias_a_frente ?? DEFAULT_DAYS) * DAY_MS);
    if (window !== null && !withPeriod) {
      from = window.de;
      until = window.ate;
    } else if (window !== null && input.dias_a_frente !== undefined) {
      from = new Date(Math.max(window.de.getTime(), now.getTime()));
      until = new Date(
        Math.max(from.getTime() + input.dias_a_frente * DAY_MS, window.ate.getTime() + (input.dias_a_frente - 1) * DAY_MS),
      );
    }

    const query = await organizationAvailableSlots(ctx.supabase, ctx.organizationId, {
      eventTypeSlug: input.event_type_slug,
      ownerUserId: input.owner_user_id ?? null,
      de: from,
      ate: until,
      agora: now,
    });

    if (!query.ok) {
      return {
        horarios: [],
        motivo: query.codigo,
        mensagem: query.motivoParaCliente,
      };
    }

    const dayRequest = input.dia;
    const slotsOfPeriod =
      dayRequest === undefined
        ? query.slots
        : query.slots.filter((s) => {
            const local = localDayISO(s.inicio, query.fusoDaRegra);
            return withPeriod ? local >= dayRequest : local === dayRequest;
          });
    return payloadOfHours(query, slotsOfPeriod, input.limite ?? HOURS_DEFAULT);
  },
};


const listShape = {
  contact_id: z
    .string()
    .uuid()
    .optional()
    .describe(
      "the PERSON's id (the conversation's contact). This is the one you want in almost every case: the `lead_id` field of the turn's context carries exactly the contact's id, so pass that value HERE.",
    ),
  lead_id: z
    .string()
    .uuid()
    .optional()
    .describe(
      "the DEAL's id in the pipeline (the opportunity), not the person's. Only use it when looking up the appointments linked to a specific deal.",
    ),
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe(
      "a calendar day, in the YYYY-MM-DD format, counted IN THE ORGANIZATION'S TIME ZONE — 10pm in New York belongs to that day. For a range with an exact time, prefer `de` + `ate`.",
    ),
  de: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      `start of the PERIOD, as an ISO instant with time zone (e.g.: 2026-09-01T00:00:00-03:00). With \`ate\`, it lists the organization's WHOLE calendar in the range — no other filter is needed. Both come together; the window accepts at most ${MAX_DAYS} days.`,
    ),
  ate: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      `end of the PERIOD, as an ISO instant with time zone. It always comes together with \`de\`, and the window accepts at most ${MAX_DAYS} days — more than that is refused.`,
    ),
  depois_de: z
    .string()
    .optional()
    .describe(
      "cursor for the NEXT page: it's the value of `proximo` from the previous response, passed as it is. Only use it when `proximo` comes filled in; without a cursor, reading starts from the beginning.",
    ),
  owner_user_id: z.string().uuid().optional(),
  situacao: z.enum(APPOINTMENT_STATES).optional(),
  limite: z.number().int().min(1).max(50).optional(),
};

export const crmListAppointments: McpToolDefinition<typeof listShape> = {
  name: "crm_list_appointments",
  description:
    `Lists the appointments with a SET TIME for a customer, a team member's day or a PERIOD, with the status of each. Provide at least one filter: contact_id, lead_id, dia, owner_user_id or the de+ate PAIR — without a filter the call is refused. The de+ate pair is the only one that doesn't need the others: with both provided the listing covers the organization's WHOLE calendar in the range, in windows of up to ${MAX_DAYS} days (one week per call is what a calendar draws). Pagination is by cursor: when the response brings \`proximo\` filled in, call again passing it in \`depois_de\` until it comes back \`null\`. DON'T CONFUSE IT WITH \`crm_list_followups\`, which lists FOLLOW-UPS — the times we decided to talk again, with nothing agreed with the customer. Here it's what was agreed WITH them and takes up an agent's time. The same customer can have both. USE IT BEFORE BOOKING and before chasing: a customer who already has an appointment booked shouldn't be offered a time as if they didn't, or be chased as if they were stalled. In a support conversation, it lists only the appointments of this conversation's contact. When RESCHEDULING this list is step 1, NOT the end of the turn: continue in the same reply with \`crm_find_free_slots\` for the requested day and \`crm_reschedule_appointment\`, and ONLY THEN reply to the customer — stopping here with a message ("I have a slot, want to confirm?") leaves the calendar on the old day with the conversation looking resolved.`,
  inputSchema: listShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const ofShift = ctx.contatoDoTurno;
    const leadId = ofShift && input.lead_id === ofShift ? undefined : input.lead_id;
    if (ofShift) {
      const outsideOfShift =
        (input.contact_id !== undefined && input.contact_id !== ofShift) ||
        (leadId !== undefined &&
          (await dealContact(
            { supabase: ctx.supabase, organizationId: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
            leadId,
          )) !== ofShift);
      if (outsideOfShift) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the appointments of someone who isn't this customer aren't yours to see; carry on the conversation with whoever is talking.",
        };
      }
    }
    const r = await listAppointments(ctx.supabase, ctx.organizationId, {
      contactId: ofShift ?? input.contact_id ?? null,
      leadId: leadId ?? null,
      dia: input.dia ?? null,
      ownerUserId: input.owner_user_id ?? null,
      situacao: input.situacao ?? null,
      de: input.de ?? null,
      ate: input.ate ?? null,
      depoisDe: input.depois_de ?? null,
      comLeadIds: true,
      limite: input.limite ?? 20,
    });

    if (!r.ok) {
      return { compromissos: [], motivo: r.codigo, mensagem: r.motivoParaCliente };
    }

    const names = await agentNamesWith(
      ctx.supabase,
      ctx.organizationId,
      r.agendamentos.map((a) => a.donoId),
    );

    return {
      compromissos: r.agendamentos.map((a) => ({
        id: a.id,
        titulo: a.titulo,
        inicio: a.iniciaEm,
        fim: a.terminaEm,
        fuso: a.fuso,
        quando: localLabel(new Date(a.iniciaEm), a.fuso),
        fim_quando: localLabel(new Date(a.terminaEm), a.fuso),
        situacao: a.situacao,
        meet_state: a.meetingState,
        meeting_url: a.meetingState === "ready" ? a.meetingUrl : null,
        contato_id: a.contatoId,
        atendente_id: a.donoId,
        contato: { id: a.contatoId, nome: a.contatoNome },
        atendente: {
          id: a.donoId,
          nome: a.donoId ? (names.get(a.donoId) ?? null) : null,
        },
        tipo: a.tipo ?? null,
        local: a.local ?? { tipo: null, descricao: null },
        lead_ids: a.leadIds ?? [],
      })),
      proximo: r.proximo ?? null,
    };
  },
};


// AS ESCRITAS

const GUIDANCE_BY_CODE: Record<string, string> = {
  agenda_horario_indisponivel:
    "that time just became unavailable. Call `crm_find_free_slots` again and offer one of the times that come back.",
  agenda_fora_da_jornada:
    "that time is outside the agent's working hours. Call `crm_find_free_slots` and offer one of the ones it returns — don't insist on the requested time.",
  agenda_tipo_desativado:
    "that service type isn't being booked right now. Ask which other service works, or say someone from the team will confirm.",
  agenda_sem_responsavel:
    "that service doesn't have anyone responsible set yet. Don't make up times: say someone from the team will confirm.",
  agenda_disponibilidade_invalida:
    "I can't read that agent's calendar right now. Don't offer times and don't say there are no openings — say someone from the team will confirm.",
  agenda_ja_cancelado:
    "that appointment was already canceled. It's not an error: carry on without canceling again.",
  agenda_ainda_nao_aconteceu:
    "that appointment hasn't started yet, so there's no outcome to record. If the person said they're not coming, use `crm_cancel_appointment`; if they want another day, `crm_reschedule_appointment`.",
  not_found: "I couldn't find that appointment. Confirm with `crm_list_appointments` before trying again.",
  internal_error: "I couldn't complete it right now. Say someone from the team will confirm, and don't repeat the attempt.",
};

async function withoutBreakOShift<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T | { [k: string]: unknown; motivo: string; mensagem: string }> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e; 
    return {
      [key]: false,
      motivo: e.code,
      mensagem:
        GUIDANCE_BY_CODE[e.code] ??
        "I couldn't complete it right now. Say someone from the team will confirm the time.",
    };
  }
}

const DESCRIPTION_OF_GUEST =
  "email of someone FROM THE TEAM (a user of this company) who also takes part in the appointment — for example, the consultant running the meeting. A customer's or third party's email is REFUSED: the contact being served already goes into the invite via the profile's email, when there is one.";

async function guestIsOfTeam(ctx: McpContext, email: string): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", ctx.organizationId)
    .is("revoked_at", null);
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  const target = email.trim().toLowerCase();
  const emails = await Promise.all(
    ((data ?? []) as Array<{ user_id: string }>).map(async (m) => {
      const r = await ctx.supabase.auth.admin.getUserById(m.user_id);
      if (r.error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, r.error.message);
      return r.data.user?.email?.trim().toLowerCase();
    }),
  );
  return emails.includes(target);
}

function appointmentWithTimeLocal(r: Record<string, unknown>): Record<string, unknown> {
  if (typeof r.starts_at !== "string" || typeof r.time_zone !== "string") return r;
  return {
    ...r,
    quando: localLabel(new Date(r.starts_at), r.time_zone),
    ...(typeof r.ends_at === "string"
      ? { fim_quando: localLabel(new Date(r.ends_at), r.time_zone) }
      : {}),
  };
}

const bookShape = {
  event_type_slug: z.string().min(1).describe("the readable identifier of the service type"),
  starts_at: z.string().datetime({ offset: true }).describe("the exact start instant, coming from `crm_find_free_slots`"),
  contact_id: z.string().uuid().describe("who will be served"),
  owner_user_id: z.string().uuid().optional(),
  participant_name: z.string().trim().min(1).max(120).optional().describe("Name of the person being served, when it's different from the responsible contact. Don't make it up."),
  participants: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional().describe("People explicitly requested for the same service and time. Reserves the whole group or refuses without creating part of it."),
  expected_service_revision: z.number().int().positive().optional().describe("Revision that came back from the service lookup."),
  title: z.string().min(1).max(200).optional(),
  notes: z
    .string()
    .max(2000)
    .optional()
    .describe("INTERNAL team note. It doesn't appear on the customer's calendar."),
  description: z
    .string()
    .max(2000)
    .optional()
    .describe("note visible on the calendar (appointment description)"),
  location_details: z
    .string()
    .max(300)
    .optional()
    .describe("address or location of THIS appointment. Empty erases what the type suggested."),
  guest_email: z
    .string()
    .email()
    .max(320)
    .optional()
    .describe(DESCRIPTION_OF_GUEST),
};

export const crmBookAppointment: McpToolDefinition<typeof bookShape> = {
  name: "crm_book_appointment",
  description:
    "Books an appointment at a TIME AGREED between the customer and an agent — consultation, session, visit, meeting. Use it when the customer CHOSE a time and will show up: this reserves a team member's time, and the customer counts on it. In the current conversation, booking Google Meet also schedules delivering the link in this conversation when it's ready. DON'T use it to 'talk to the customer again later' — that's a follow-up, and the tool is the follow-up scheduler. The difference: here BOTH sides agreed and someone will wait; there it's our internal decision and the customer knows nothing about it. ⚠️ It's NOT for RESCHEDULING: if the customer ALREADY has an appointment booked and asks for another day or time, that's `crm_reschedule_appointment` — here a SECOND appointment is created and the old one stays in place, with two contradictory notifications. Find the appointment's id with `crm_list_appointments` (without `dia`) before moving it. Call `crm_find_free_slots` FIRST and use a `starts_at` that came from there — booking a time that isn't free is refused, and the refusal tells you to look it up again. ⚠️ Some services require a team member to approve: for those, the time is RESERVED and the result brings `aguarda_confirmacao: true`. When it comes like that, DON'T say it's confirmed — say you set the time aside and the team will confirm.",
  inputSchema: bookShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    withoutBreakOShift("marcado", async () => {
      const type = await typeIdBySlug(ctx.supabase, ctx.organizationId, input.event_type_slug);
      if (!type) {
        return {
          marcado: false,
          motivo: "tipo_desconhecido",
          mensagem: `there's no service called "${input.event_type_slug}". Ask what type of service the person wants.`,
        };
      }
      if (input.guest_email !== undefined && !(await guestIsOfTeam(ctx, input.guest_email))) {
        return {
          marcado: false,
          motivo: "convidado_fora_da_equipe",
          mensagem:
            "NOTHING was booked: the invite can only include the email of someone from this company's team. Book again WITHOUT `guest_email` and, if the person wants another participant, say the team will add them to the invite.",
        };
      }
      const r = await bookAppointmentHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
          meetingBooking: ctx.meetingBooking,
          ...(ctx.idempotencyKey !== undefined ? { idempotencyKey: ctx.idempotencyKey } : {}),
          ...(ctx.sourceJobId !== undefined ? { sourceJobId: ctx.sourceJobId } : {}),
        },
        {
          event_type_id: type.id,
          starts_at: input.starts_at,
          contact_id: input.contact_id,
          ...(input.owner_user_id ? { owner_user_id: input.owner_user_id } : {}),
          ...(input.title ? { title: input.title } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.location_details !== undefined
            ? { location_details: input.location_details }
            : {}),
          ...(input.guest_email !== undefined ? { guest_email: input.guest_email } : {}),
          ...(input.participant_name !== undefined ? { participant_name: input.participant_name } : {}),
          ...(input.participants !== undefined ? { participants: input.participants } : {}),
          ...(input.expected_service_revision !== undefined ? { expected_service_revision: input.expected_service_revision } : {}),
        },
      );
      const awaitsConfirmation = r.status === "pending";
      const notices = [
        awaitsConfirmation
          ? `${(r.service_booking_mode && r.service_booking_mode !== "individual" ? "The person was RESERVED for this service — but " : "The time was RESERVED for this person, and nobody else can take it — but ")}is NOT confirmed yet: someone from the team needs to approve it. Don't say it's confirmed, booked or guaranteed. Say the time was set aside and the team will confirm.`
          : null,
        r.meeting_state === "pending"
          ? "The link is still being created. Don't make up a link or claim it was already sent."
          : null,
      ].filter(Boolean);
      if (r.service_occurrence_id) notices.push("The CRM booking and the Google publication are separate states. Use the receipt's google_publication state; don't claim a publication or communication that hasn't been proven yet.");

      return {
        marcado: r.service_occurrence_id ? r.status === "pending" || r.status === "confirmed" : true,
        compromisso: appointmentWithTimeLocal(r),
        aguarda_confirmacao: awaitsConfirmation,
        ...(notices.length > 0 ? { mensagem: notices.join(" ") } : {}),
      };
    }),
};

async function bookTime(
  ctx: McpContext,
  args: {
    eventTypeSlug: string;
    startsAt: string;
    contactId: string;
    ownerUserId?: string;
    title?: string;
    notes?: string;
    guestEmail?: string;
    participants?: string[];
    participantName?: string;
    serviceRevision?: number;
  },
): Promise<unknown> {
  return crmBookAppointment.handler(
    {
      event_type_slug: args.eventTypeSlug,
      starts_at: args.startsAt,
      contact_id: args.contactId,
      ...(args.ownerUserId !== undefined ? { owner_user_id: args.ownerUserId } : {}),
      ...(args.title !== undefined ? { title: args.title } : {}),
      ...(args.notes !== undefined ? { notes: args.notes } : {}),
      ...(args.guestEmail !== undefined ? { guest_email: args.guestEmail } : {}),
      ...(args.participants !== undefined ? { participants: args.participants } : {}),
      ...(args.participantName !== undefined ? { participant_name: args.participantName } : {}),
      ...(args.serviceRevision !== undefined ? { expected_service_revision: args.serviceRevision } : {}),
    },
    ctx,
  );
}

const queryAndBookShape = {
  event_type_slug: z.string().min(1).describe("the readable identifier of the service type"),
  participant_name: bookShape.participant_name,
  participants: bookShape.participants,
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dia deve estar em YYYY-MM-DD")
    .describe(
      "the CALENDAR day the customer asked for, in YYYY-MM-DD. The server applies the calendar's time zone: never add or subtract hours to \"fix\" the time zone.",
    ),
  horario: z
    .string()
    .regex(/^\d{1,2}:\d{2}$/, "horario must be in HH:mm")
    .describe(
      "the LOCAL TIME the customer asked for on the same day as the `dia` field, in HH:mm (e.g.: \"14:00\"). It's the time that appears in `quando` in the lookup — the same as the agent's clock.",
    ),
  contact_id: z.string().uuid().describe("who will be served"),
  owner_user_id: z.string().uuid().optional(),
  title: z.string().min(1).max(200).optional(),
  notes: z.string().max(2000).optional(),
  guest_email: z
    .string()
    .email()
    .max(320)
    .optional()
    .describe(DESCRIPTION_OF_GUEST),
};

export const crmFindAndBookAppointment: McpToolDefinition<typeof queryAndBookShape> = {
  name: "crm_find_and_book_appointment",
  description:
    "Checks ONE time and, if it's free, BOOKS it in the SAME call. Use it when the customer HAS ALREADY said the day AND the time (\"Thursday at 2pm\", \"tomorrow morning at 9\") and that pair hasn't been checked yet: here lookup and booking are a single decision, and it's the preferred path — ending the turn with the time only looked up leaves the customer without a booking. ⚠️ It's NOT for RESCHEDULING: if the customer ALREADY has an appointment booked and asks for another day or time, that's `crm_reschedule_appointment` — here a SECOND appointment is created and the old one stays in place, with two contradictory notifications. Find the appointment's id with `crm_list_appointments` (without `dia`) before moving it. Don't use it when the customer hasn't chosen a time yet (then it's `crm_find_free_slots`) or to talk to them again later (that's a follow-up, another tool). If the time is NOT free, NOTHING is booked: the response brings `marcado: false` and the `horarios` list for that day — offer one of those options to the customer, don't ask for another day without showing what exists. The booked time is the one the calendar confirmed as free, so use `inicio`/`quando` from the result when talking to the person. ⚠️ Some services require team approval: for those the result brings `aguarda_confirmacao: true` — say you set the time aside and the team will confirm, never that it's confirmed.",
  inputSchema: queryAndBookShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const now = new Date();
    const { de: from, ate: until } = rangeBroadOfDay(input.dia);

    const query = await organizationAvailableSlots(ctx.supabase, ctx.organizationId, {
      eventTypeSlug: input.event_type_slug,
      ownerUserId: input.owner_user_id ?? null,
      de: from,
      ate: until,
      agora: now,
    });

    if (!query.ok) {
      return {
        marcado: false,
        horarios: [],
        motivo: query.codigo,
        mensagem: query.motivoParaCliente,
      };
    }

    const slotsOfDay = query.slots.filter(
      (s) => localDayISO(s.inicio, query.fusoDaRegra) === input.dia,
    );
    const request = normalizeTime(input.horario);
    const found = slotsOfDay.find(
      (s) => timeLocalOfLabel(localLabel(s.inicio, query.fusoDaRegra)) === request,
    );

    if (found === undefined) {
      return {
        ...payloadOfHours(query, slotsOfDay, HOURS_DEFAULT),
        marcado: false,
        motivo: "horario_indisponivel",
        mensagem:
          `${request} isn't free on ${input.dia}, and NOTHING was booked. Offer the customer one of the options in \`horarios\` (it's what the calendar really has that day); if the list comes empty, offer to look up another day with \`crm_find_free_slots\`.`,
      };
    }

    const result = await bookTime(ctx, {
      eventTypeSlug: input.event_type_slug,
      startsAt: found.inicio.toISOString(),
      contactId: input.contact_id,
      ...(input.owner_user_id !== undefined ? { ownerUserId: input.owner_user_id } : {}),
      ...(input.participants !== undefined ? { participants: input.participants } : {}),
      ...(input.participant_name !== undefined ? { participantName: input.participant_name } : {}),
      ...(query.servico ? { serviceRevision: query.servico.revision } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.guest_email !== undefined ? { guestEmail: input.guest_email } : {}),
    });

    const refused =
      typeof result === "object" &&
      result !== null &&
      (result as { marcado?: unknown }).marcado === false;

    if (refused) {
      const reasonOfRefusal = (result as { motivo?: unknown }).motivo;
      const payload = payloadOfHours(
        query,
        reasonOfRefusal === "convidado_fora_da_equipe"
          ? slotsOfDay
          : slotsOfDay.filter((s) => s !== found),
        HOURS_DEFAULT,
      );
      const offersOfList =
        reasonOfRefusal === "agenda_horario_indisponivel" && payload.horarios.length > 0;
      return {
        ...payload,
        ...(result as Record<string, unknown>),
        ...(offersOfList
          ? {
              mensagem:
                "that time just became unavailable and NOTHING was booked. Offer the customer one of the options in `horarios` from this same response — don't call the lookup again.",
            }
          : {}),
      };
    }

    return {
      ...(result as Record<string, unknown>),
      inicio: found.inicio.toISOString(),
      quando: localLabel(found.inicio, query.fusoDaRegra),
      agenda_externa_nunca_lida: query.agendaExternaNuncaLida,
      ...(query.agendaExternaNuncaLida
        ? { mensagem: withCaveatOfCalendarNeverRead(result) }
        : {}),
    };
  },
};

const rescheduleShape = {
  appointment_id: z
    .string()
    .uuid()
    .describe(
      "the appointment, coming from `crm_list_appointments` without `dia` for this conversation — a guessed `dia` returns an empty list and the appointment doesn't show up.",
    ),
  new_starts_at: z.string().datetime({ offset: true }).describe("the new start, coming from `crm_find_free_slots`"),
  notes: z.string().max(2000).optional(),
};

export const crmRescheduleAppointment: McpToolDefinition<typeof rescheduleShape> = {
  name: "crm_reschedule_appointment",
  description:
    "Moves an appointment already booked to another time, keeping the same customer and the same type. Use it when the customer asked to change the day or time. RESCHEDULING ISN'T CANCELING AND BOOKING AGAIN: it's the SAME appointment changing time, the history stays as one and the reminder is redone on its own. If you cancel and book, the customer gets two contradictory notifications and their timeline starts saying they gave up and came back — which didn't happen. The `appointment_id` comes from `crm_list_appointments` — call it without `dia` to find this conversation's appointment before moving it. Confirm the new time with `crm_find_free_slots` first: an unavailable time is refused.",
  inputSchema: rescheduleShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    withoutBreakOShift("remarcado", async () => {
      const r = await updateAppointmentHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        {
          id: input.appointment_id,
          starts_at: input.new_starts_at,
          ...(input.notes ? { notes: input.notes } : {}),
        },
      );
      return { remarcado: true, compromisso: appointmentWithTimeLocal(r) };
    }),
};

const cancelShape = {
  appointment_id: z.string().uuid(),
  reason: z.string().min(3).max(500),
};

export const crmCancelAppointment: McpToolDefinition<typeof cancelShape> = {
  name: "crm_cancel_appointment",
  description:
    "Cancels an appointment that hasn't happened yet and FREES the time for someone else. Use it when the customer said they're not coming, or asked to cancel. DON'T use it for 'I don't need to talk to this customer anymore' — that's `crm_cancel_followup`. DON'T use it to reschedule: if the customer wants another day, use `crm_reschedule_appointment`; canceling releases the time and it can be taken by another customer in seconds, and that can't be undone. Provide `reason` — it's what the team will read when they see the free slot.",
  inputSchema: cancelShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    withoutBreakOShift("cancelado", async () => {
      const r = await cancelAppointmentHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        { id: input.appointment_id, reason: input.reason },
      );
      return { cancelado: true, compromisso: appointmentWithTimeLocal(r) };
    }),
};

const confirmShape = {
  appointment_id: z.string().uuid().describe("o compromisso, vindo de `crm_list_appointments`"),
  notes: z.string().max(2000).optional(),
};

export const crmConfirmAppointment: McpToolDefinition<typeof confirmShape> = {
  name: "crm_confirm_appointment",
  description:
    "Confirms that the customer WILL SHOW UP to an appointment that was waiting for their reply. Use it when they say they're coming — 'confirmed', 'go ahead and book', 'I'll be there'. For a service that requires team approval, the customer's reply doesn't replace that approval: the booking keeps waiting for the team. It only works for an appointment in the `pending` status: call `crm_list_appointments` first and check the status. Confirming what was already confirmed returns `ja_estava: true` — it's not an error, and not a reason to tell the person again. DON'T use it to say the appointment HAPPENED: that's `crm_set_appointment_outcome`, and it's after the time.",
  inputSchema: confirmShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    withoutBreakOShift("confirmado", async () => {
      const r = await updateAppointmentHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        {
          id: input.appointment_id,
          status: "confirmed",
          ...(input.notes ? { notes: input.notes } : {}),
        },
      );
      return { confirmado: true, compromisso: appointmentWithTimeLocal(r) };
    }),
};

const outcomeShape = {
  appointment_id: z.string().uuid().describe("o compromisso, vindo de `crm_list_appointments`"),
  outcome: z
    .enum(["completed", "no_show"])
    .describe("`completed` = the person was served; `no_show` = they didn't show up and didn't let us know"),
  notes: z.string().max(2000).optional(),
};

export const crmSetAppointmentOutcome: McpToolDefinition<typeof outcomeShape> = {
  name: "crm_set_appointment_outcome",
  description:
    "Proposes to the team to record attendance or a no-show after the appointment starts. Attendance requires human confirmation in the Calendar; text interpreted by the assistant isn't authorization. If the person said they're not coming, use crm_cancel_appointment for the operational cancellation.",
  inputSchema: outcomeShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    withoutBreakOShift("registrado", async () => {
      if (ctx.actor.type !== "user") return { registrado: false, requer_confirmacao_humana: true,
        orientacao: "Ask the team to open the appointment in the Calendar and confirm attendance.",
        href: `/app/calendar?compromisso=${input.appointment_id}` };
      const r = await updateAppointmentHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        {
          id: input.appointment_id,
          status: input.outcome,
          ...(input.notes ? { notes: input.notes } : {}),
        },
      );
      return { registrado: true, compromisso: appointmentWithTimeLocal(r) };
    }),
};
