import { guardServiceEffect } from "@/lib/customer-service/fronteira-server";
import { currentExecutionBoundary } from "@/lib/customer-service/fronteira-server";
import { updateServiceSources } from "@/lib/calendar/services/consulta";
import { serviceExecution, serviceReceipt, serviceRpc } from "@/lib/calendar/services/escrita";
import { createAdminClient } from "@/lib/supabase/admin";
import { randomUUID } from "node:crypto";
import type { Json } from "@/lib/database.types";
/** The RULE for booking, rescheduling and cancelling — outside the route, on purpose. */
import {
  noticePayload,
  type AppointmentSlice,
  type AppointmentServiceType,
} from "@/lib/calendar/aviso-do-compromisso";
import { collectBusyTimes, organizationAvailableSlots } from "@/lib/calendar/consulta";
import { normalizeTeamGuests, splitTeamGuests } from "@/lib/calendar/convidados-da-equipe";
import {
  MAX_DURATION_MIN,
  MIN_DURATION_MIN,
  isSelectedDurationValid,
} from "@/lib/calendar/duracao-escolhida";
import { afterSlotReleased, closeConfirmedWaitlistOffer } from "@/lib/calendar/encaixe-supabase";
import { overlaps } from "@/lib/calendar/horarios-livres";
import {
  transitionActivity,
  actorForTimeline,
  transitionTrigger,
  type PreviousStatus,
  type Transition,
} from "@/lib/calendar/laco";
import {
  ALVO_DE_VINCULO_DO_AGENDAMENTO,
  ENTIDADE_DO_AGENDAMENTO,
  GENERIC_TYPE_NAME,
  VINCULO_DE_AGENDAMENTO,
} from "@/lib/calendar/tipos";
import { ApiError } from "@/lib/api/types";
import { withIdempotency, bodyHash } from "@/lib/api/idempotency";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { roleAtLeast } from "@/lib/auth/types";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { recordActivityFailure } from "@/lib/leads/activity-write-failure";
import { moveLeadToSchedulingStage } from "@/lib/leads/appointment-stage-move";
import { logger } from "@/lib/logger";
import type { SupabaseClient } from "@supabase/supabase-js";

type SB = SupabaseClient;

/** THE TEAM GUESTS, CHECKED BEFORE WRITING (#4006). */
async function checkedTeamGuests(
  supabase: SB,
  ctx: { organization_id: string; requestId: string },
  ids: readonly string[] | null | undefined,
): Promise<string[]> {
  const requested = normalizeTeamGuests(ids);
  if (!requested.length) return [];
  const { data, error } = await supabase
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", ctx.organization_id)
    .in("user_id", requested)
    .is("revoked_at", null);
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  const { aceitos: accepted, recusados: rejected } = splitTeamGuests(
    requested,
    new Set(((data ?? []) as Array<{ user_id: string }>).map((m) => String(m.user_id).toLowerCase())),
  );
  if (rejected.length) {
    throw new ApiError(
      422,
      "convidado_fora_da_organizacao",
      undefined,
      ctx.requestId,
      `These people aren't part of this organization's team: ${rejected.join(", ")}. Remove them from the guest list to save the appointment.`,
    );
  }
  return accepted;
}


/** The collection refusal becomes a wire code — a map, not scattered `if`s. */
const CODIGO_DA_RECUSA = {
  tipo_desconhecido: { status: 404, code: "not_found" },
  tipo_desativado: { status: 422, code: "agenda_tipo_desativado" },
  sem_responsavel: { status: 422, code: "agenda_sem_responsavel" },
  jornada_mal_configurada: { status: 422, code: "agenda_disponibilidade_invalida" },
  erro_interno: { status: 500, code: "internal_error" },
} as const;

export interface BookAppointmentInput {
  event_type_id: string;
  starts_at: string;
  owner_user_id?: string;
  contact_id?: string;
  conversation_id?: string;
  title?: string;
  notes?: string;
  /** Appointment note — the external calendar's `description` field. */
  description?: string;
  /**
   * Address/place for THIS appointment. Absent inherits the type's; `""` stores
   * empty — whoever erased what the type suggested meant to erase, not inherit again.
   */
  location_details?: string;
  /** External guest, typed on screen. `""` clears it; absent leaves it alone. */
  guest_email?: string;
  /** TEAM guests (#4006) — ids of ACTIVE members of this organization. */
  team_guest_user_ids?: string[];
  participant_name?: string;
  participants?: string[];
  /** This appointment's duration, in minutes — absent, the type's (issue #3709). */
  duration_minutes?: number;
  /**
   * The reserved place and how many people are coming (issue #4029). A service with
   * places refuses without `space_id` (`space_required`) instead of picking the table …
   */
  space_id?: string;
  party_size?: number;
  expected_service_revision?: number;
}

export interface UpdateAppointmentInput {
  id: string;
  revision?: number;
  outcome_message_id?: string;
  confirmation_next_at?: string;
  starts_at?: string;
  status?: "confirmed" | "completed" | "no_show";
  notes?: string;
  /** Same as `MarcarInput`: `""` uninvites, absent leaves it alone. */
  guest_email?: string;
  /** Same as `MarcarInput`: `[]` uninvited the team, absent leaves it alone. */
  team_guest_user_ids?: string[];
  /**
   * The block's text on the grid (#3776). Absent leaves it alone; empty is a REFUSAL — the
   * editing rule, and the why, are in `appointmentTitleSchema` in the route.
   */
  title?: string;
  /**
   * The NEW duration of this appointment, in minutes — the SECOND door to the same
   * #3709 field (#4450).
   */
  duration_minutes?: number;
}

export interface CancelAppointmentInput {
  id: string;
  revision?: number;
  reason: string;
}

/** A COLLEAGUE'S CALENDAR IS ONLY THE COLLEAGUE'S WHEN THE ORGANIZATION TURNS THE OPTION OFF. */
async function colleaguesCanChangeCalendar(supabase: SB, ctx: HandlerCtx): Promise<boolean> {
  const { data, error } = await supabase.rpc("fn_colegas_podem_mexer_na_agenda", {
    p_org: ctx.organization_id,
  });
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  // Absent or a strange body counts as ON — the default, the same rule as the database and
  // `colegasPodemMexerNaAgendaLigado` (lib/schemas/settings.ts).
  return data !== false;
}

/** The refusal to touch someone else's calendar with the option off — a single sentence. */
const COLLEAGUE_REFUSAL =
  "This company has “Agents can change their colleagues' calendars” turned off: you can only change the appointments you're responsible for. Ask a manager or administrator.";

/** THE QUESTION THAT COMES BEFORE THE READ — and it is what avoids reading the option for nothing. */
export function canSettingRestrictCalendarEdits(actor: Actor, isOwner: boolean): boolean {
  // AI and integration aren't "an attendant" and have no calendar of their own: what
  // governs them is the token's role, enforced in the route.
  if (actor.type !== "user") return false;
  // Manager and Administrator keep changing everything — the decision names both.
  if (roleAtLeast(actor.role, "manager")) return false;
  // The owner changes what is theirs at ANY position of the option. An appointment WITHOUT
  // an owner (`isOwner` false for everyone) stays with Manager and Administrator, above.
  return !isOwner;
}

export function rejectChangeToSomeoneElsesCalendar(
  actor: Actor,
  optionOn: boolean,
  isOwner: boolean,
): boolean {
  // ON is the default and the long-standing behaviour: nothing changes.
  return canSettingRestrictCalendarEdits(actor, isOwner) && !optionOn;
}

/** Is the option off and the appointment NOT the requester's? */
async function requireAppointmentOwner(
  supabase: SB,
  ctx: HandlerCtx,
  atual: Record<string, unknown>,
): Promise<void> {
  // A group service with no professional is a team calendar, not a colleague's private calendar.
  if (atual.service_occurrence_id && atual.owner_user_id === null) return;
  const isOwner = ctx.actor.type === "user" && atual.owner_user_id === ctx.actor.id;
  if (!canSettingRestrictCalendarEdits(ctx.actor, isOwner)) return;
  const enabled = await colleaguesCanChangeCalendar(supabase, ctx);
  if (!rejectChangeToSomeoneElsesCalendar(ctx.actor, enabled, isOwner)) return;
  throw new ApiError(403, "appointment_do_colega", undefined, ctx.requestId, COLLEAGUE_REFUSAL);
}

const CALENDAR_IDEMPOTENCY_ENDPOINT = "/api/v1/agenda/agendamentos";

/**
 * Creates the receipt in the shared handler, where REST and MCP reach the same
 * persistent effect. External requests provide the key through the header;
 */
export async function bookAppointmentHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: BookAppointmentInput,
): Promise<Record<string, unknown>> {
  const idempotencyKey =
    ctx.idempotencyKey ??
    (ctx.sourceJobId ? `agent-job:${ctx.sourceJobId}:${bodyHash(input)}` : null);
  if (idempotencyKey === null) return runAppointmentCreation(supabase, ctx, input);

  const outcome = await withIdempotency({
    db: supabase,
    organizationId: ctx.organization_id,
    endpoint: CALENDAR_IDEMPOTENCY_ENDPOINT,
    chave: idempotencyKey,
    corpo: input,
    executar: async () => ({
      resposta: await runAppointmentCreation(supabase, ctx, input),
      status: 201,
    }),
  });

  if (outcome.tipo === "conflito") {
    throw new ApiError(
      409,
      "idempotency_conflict",
      undefined,
      ctx.requestId,
      "This idempotency key has already been used with different content.",
    );
  }
  if (outcome.tipo === "em_curso") {
    throw new ApiError(
      409,
      "idempotency_in_progress",
      undefined,
      ctx.requestId,
      "The same request is still in progress. Try again in a moment.",
    );
  }
  if (outcome.tipo === "replay" && outcome.resposta.service_occurrence_id) {
    const receipts = Array.isArray(outcome.resposta.appointments) ? outcome.resposta.appointments as Record<string, unknown>[] : [outcome.resposta];
    const { data: rows, error } = await supabase.from("calendar_appointments").select("*")
      .eq("organization_id", ctx.organization_id).in("id", receipts.map((r) => String(r.id)));
    if (error || !rows || rows.length !== receipts.length) throw new ApiError(409, "conflict", undefined, ctx.requestId, "The receipt changed. Check the current bookings before continuing.");
    const current = rows.map((row) => serviceReceipt({ ...row, deduplicated: true }));
    return { ...current[0], ...(Array.isArray(outcome.resposta.appointments) ? { appointments: current } : {}) };
  }
  return outcome.resposta;
}

async function runAppointmentCreation(
  supabase: SB,
  ctx: HandlerCtx,
  input: BookAppointmentInput,
): Promise<Record<string, unknown>> {
  const start = new Date(input.starts_at);

  // THE DURATION CHOSEN WHEN BOOKING (issue #3709). Outside the templates' range it is a
  // NAMED refusal, not a silent swap for the default:
  if (input.duration_minutes !== undefined && !isSelectedDurationValid(input.duration_minutes)) {
    throw new ApiError(
      422,
      "agenda_duracao_invalida",
      undefined,
      ctx.requestId,
      `The duration must be a whole number of minutes between ${MIN_DURATION_MIN} and ${MAX_DURATION_MIN}.`,
    );
  }

  const { data: eventType, error: typeError } = await supabase
    .from("calendar_event_types")
    .select(
      "id, name, is_active, duration_minutes, default_owner_user_id, requires_confirmation, location_kind, location_details, service_enabled",
    )
    .eq("organization_id", ctx.organization_id)
    .eq("id", input.event_type_id)
    .maybeSingle();
  if (typeError) throw new ApiError(500, "internal_error", undefined, ctx.requestId, typeError.message);
  if (!eventType) {
    throw new ApiError(404, "not_found", undefined, ctx.requestId, "Appointment type not found.");
  }
  if (!eventType.is_active) {
    throw new ApiError(422, "agenda_tipo_desativado", undefined, ctx.requestId, `"${eventType.name}" is turned off.`);
  }

  if (eventType.service_enabled) {
    // ⚠️ IN A SERVICE THE DURATION ISN'T THE BOOKING'S. It comes from the published calendar
    // (`calendar_service_schedule.duration_minutes`, per band or per time) and …
    if (input.duration_minutes !== undefined) {
      throw new ApiError(
        422,
        "agenda_duracao_do_servico",
        undefined,
        ctx.requestId,
        "For this service the duration is set in the service's calendar and can't be changed when booking.",
      );
    }
    // The service booking doesn't write `team_guest_user_ids` (`fn_calendar_service_book`
    // lists the columns one by one):
    if (input.team_guest_user_ids?.length) {
      throw new ApiError(
        422,
        "agenda_equipe_no_servico",
        undefined,
        ctx.requestId,
        "For this service you can't invite the team when booking.",
      );
    }
    // Explicit server refresh. The human mutation below still goes through the session and the native writer.
    await updateServiceSources(ctx.actor.type === "user" ? createAdminClient() : supabase, ctx.organization_id, eventType.id, input.owner_user_id);
    const booking = eventType.location_kind === "google_meet" ? ctx.meetingBooking : undefined;
    if (booking && (booking.boundary.organization_id !== ctx.organization_id || booking.boundary.contact_id !== input.contact_id || ctx.actor.type !== "ai_agent"))
      throw new ApiError(403, "forbidden", undefined, ctx.requestId, "This conversation's thread changed.");
    await guardServiceEffect();
    const serviceInput = { ...input, expected_revision: input.expected_service_revision,
        operation_key: ctx.idempotencyKey ?? (ctx.sourceJobId ? `agent-job:${ctx.sourceJobId}:${bodyHash(input)}` : randomUUID()),
        conversation_id: currentExecutionBoundary()?.conversation_id ?? input.conversation_id ?? null,
        meeting_delivery: booking ? { state: "waiting_for_link", generation: randomUUID(), service_boundary: booking.boundary,
          source_operation_id: booking.sourceJobId, booking_claim: booking.claim, authorized_by: { kind: ctx.actor.type, id: ctx.actor.id } } : { state: "none" } };
    const raw = ctx.actor.type === "user"
      ? await serviceRpc(supabase, ctx, "fn_appointment_change", { p_id: null, p_revision: null, p_patch: { create_service_booking: serviceInput } }, false)
      : await serviceRpc(supabase, ctx, input.participants ? "fn_calendar_service_book_group" : "fn_calendar_service_book", { p_input: serviceInput, p_execution: serviceExecution() });
    const rows = (Array.isArray(raw) ? raw : [raw]).map(serviceReceipt);
    for (const row of rows.filter((r) => !r.deduplicated)) {
      const transition: Transition = row.status === "pending" ? "pending" : "confirmed";
      await closeTheLoop(supabase, ctx, { appointmentId: String(row.id), contactId: input.contact_id ?? null,
        atividade: transitionActivity(null, transition), gatilho: transitionTrigger(null, transition), transicao: transition,
        fusoDoCompromisso: String(row.time_zone), nomeDoTipo: eventType.name });
      void audit({ action: "agenda.appointment_created", actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
        organizationId: ctx.organization_id, resourceType: "calendar_appointment", resourceId: row.id, requestId: ctx.requestId,
        metadata: { event_type_id: eventType.id, service: true, participant_count: rows.length } });
    }
    return { ...rows[0], ...(input.participants ? { appointments: rows } : {}) };
  }

  const ownerId = input.owner_user_id ?? eventType.default_owner_user_id;
  if (!ownerId) {
    throw new ApiError(
      422,
      "agenda_sem_responsavel",
      undefined,
      ctx.requestId,
      `"${eventType.name}" has no one responsible set, and without someone responsible there's no calendar.`,
    );
  }

  // The refusal exists only when the THREE things hold together: (a) the requester is a
  // person and is below `manager` — the rule is `aOpcaoPodeRecortar` —, (b) the …
  const isOwnerOfNewAppointment = ctx.actor.type === "user" && ownerId === ctx.actor.id;
  if (canSettingRestrictCalendarEdits(ctx.actor, isOwnerOfNewAppointment)) {
    const colleagueCalendarEnabled = await colleaguesCanChangeCalendar(supabase, ctx);
    if (rejectChangeToSomeoneElsesCalendar(ctx.actor, colleagueCalendarEnabled, isOwnerOfNewAppointment)) {
      throw new ApiError(403, "appointment_do_colega", undefined, ctx.requestId, COLLEAGUE_REFUSAL);
    }
  }

  // The `contact_id` IS EXTERNAL INPUT AND MUST BE RESOLVED, not passed through.
  if (input.contact_id) {
    const { data: contact, error: contactError } = await supabase
      .from("contacts")
      .select("id")
      .eq("id", input.contact_id)
      .eq("organization_id", ctx.organization_id)
      .maybeSingle();
    if (contactError) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, contactError.message);
    }
    if (!contact) {
      throw new ApiError(404, "not_found", undefined, ctx.requestId, "Contact not found.");
    }
  }

  // The END comes from the CHOSEN duration when it came, and from the template when not.
  // Everything that depends on the block's size comes from here:
  const durationMin = input.duration_minutes ?? Number(eventType.duration_minutes);
  const end = new Date(start.getTime() + durationMin * 60_000);
  const availability = await requireFreeTime(supabase, ctx, {
    eventTypeId: eventType.id,
    donoId: ownerId,
    inicio: start,
    fim: end,
    duracaoMin: durationMin,
  });

  const booking = eventType.location_kind === "google_meet" ? ctx.meetingBooking : undefined;
  if (booking && (booking.boundary.organization_id !== ctx.organization_id || booking.boundary.contact_id !== input.contact_id || ctx.actor.type !== "ai_agent")) {
    throw new ApiError(403,"forbidden",undefined,ctx.requestId,"This conversation's thread changed.");
  }
  const delivery = booking ? { state:"waiting_for_link",generation:randomUUID(),service_boundary:booking.boundary,source_operation_id:booking.sourceJobId,
    booking_claim:booking.claim,authorized_by:{kind:ctx.actor.type,id:ctx.actor.id} } : {state:"none"};
  // The lookup may wait on the network. Revalidate the turn after it, before the write.
  await guardServiceEffect();
  const teamGuests = await checkedTeamGuests(
    supabase,
    ctx,
    input.team_guest_user_ids,
  );
  const { data: created, error: insertError } = await supabase
    .from("calendar_appointments")
    .insert({
      organization_id: ctx.organization_id,
      event_type_id: eventType.id,
      title: input.title ?? eventType.name,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      // The appointment's time zone is a first-class field: it is the BUSINESS HOURS', where
      // the time was decided, and it travels all the way to the reminder (ACHADO 09).
      time_zone: availability.fusoDaRegra,
      status: eventType.requires_confirmation ? "pending" : "confirmed",
      owner_user_id: ownerId,
      contact_id: input.contact_id ?? null,
      conversation_id: booking?.boundary.conversation_id ?? input.conversation_id ?? null,
      meeting_delivery: delivery as unknown as Json,
      location_kind: eventType.location_kind,
      location_details:
        input.location_details !== undefined
          ? input.location_details.trim() || null
          : eventType.location_details,
      description: input.description !== undefined ? input.description.trim() || null : null,
      notes: input.notes ?? null,
      // `|| null` and not `?? null`: the route lets `""` through (the field cleared on
      // screen), and an empty string stored would be a guest with no e-mail — which makes the …
      guest_email: input.guest_email || null,
      // Always an array: the column is `not null default '{}'`, and sending `null`
      // would swap the default for absence in every booking without a team.
      team_guest_user_ids: teamGuests,
      created_by_kind: authorForCreation(ctx.actor),
      created_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
      source: ctx.actor.type === "user" ? "ui" : "mcp",
    })
    .select("id, starts_at, ends_at, status, time_zone, revision, meeting_state, meeting_url")
    .single();
  if (insertError) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, insertError.message);
  }

  const transition: Transition = created.status === "pending" ? "pending" : "confirmed";
  await closeTheLoop(supabase, ctx, {
    appointmentId: created.id,
    contactId: input.contact_id ?? null,
    atividade: transitionActivity(null, transition),
    gatilho: transitionTrigger(null, transition),
    transicao: transition,
    fusoDoCompromisso: created.time_zone,
    nomeDoTipo: eventType.name,
  });

  void audit({
    action: "agenda.appointment_created",
    actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
    organizationId: ctx.organization_id,
    resourceType: "calendar_appointment",
    resourceId: created.id,
    requestId: ctx.requestId,
    metadata: { event_type_id: eventType.id, owner_user_id: ownerId, time_zone: created.time_zone },
  });

  return created as Record<string, unknown>;
}

/** ⚠️ RESCHEDULING ISN'T CANCEL AND CREATE AGAIN — it's the SAME row changing time. */
export async function updateAppointmentHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: UpdateAppointmentInput,
): Promise<Record<string, unknown>> {
  const atual = await requireAppointment(supabase, ctx, input.id, [
    "id",
    "revision",
    "event_type_id",
    "owner_user_id",
    "contact_id",
    "starts_at",
    // `ends_at` came with #3709: rescheduling PRESERVES the block's length.
    "ends_at",
    "status",
    "time_zone",
    "service_occurrence_id",
  ]);

  await requireAppointmentOwner(supabase, ctx, atual);

  if (input.revision !== undefined && input.revision !== Number(atual.revision)) throw new ApiError(409,"conflict",undefined,ctx.requestId,"The appointment changed. Reload before confirming.");
  if (atual.status === "cancelled") {
    throw new ApiError(
      422,
      "agenda_ja_cancelado",
      undefined,
      ctx.requestId,
      "This appointment was canceled. Book a new one instead of reopening this one.",
    );
  }

  const changes: Record<string, unknown> = {};
  if (input.status === "completed" || input.status === "no_show") {
    if (ctx.actor.type !== "user") throw new ApiError(403,"forbidden",undefined,ctx.requestId,"Ask the team to confirm attendance at the appointment. Interpreting text doesn't record the fact.");
    if (input.outcome_message_id) changes.outcome_message_id=input.outcome_message_id;
  }
  if(input.confirmation_next_at) changes.confirmation_next_at=input.confirmation_next_at;
  if (input.notes !== undefined) changes.notes = input.notes;
  /** THE TITLE COMES IN THROUGH THE SAME `changes` — and empty dies here TOO. */
  if (input.title !== undefined) {
    const titulo = input.title.trim();
    if (!titulo) {
      throw new ApiError(
        422,
        "agenda_titulo_vazio",
        undefined,
        ctx.requestId,
        "The appointment title can't be empty. Write a name or unmark and mark it again with the type's title.",
      );
    }
    changes.title = titulo;
  }
  // Changing ONLY the guest is neither rescheduling nor a status change, so it doesn't
  // produce `transition` — and it shouldn't:
  if (input.guest_email !== undefined) changes.guest_email = input.guest_email || null;
  // Same rule as creation: an id outside the organization is a REFUSAL, and `[]` uninvited
  // the team ("removing everyone" is a legitimate edit, not an empty field).
  if (input.team_guest_user_ids !== undefined) {
    changes.team_guest_user_ids = await checkedTeamGuests(
      supabase,
      ctx,
      input.team_guest_user_ids,
    );
  }
  let transition: Transition | null = null;

  /** THE NEW DURATION (#4450) — the SAME rule as creation. */
  if (input.duration_minutes !== undefined && !isSelectedDurationValid(input.duration_minutes)) {
    throw new ApiError(
      422,
      "agenda_duracao_invalida",
      undefined,
      ctx.requestId,
      `The duration must be a whole number of minutes between ${MIN_DURATION_MIN} and ${MAX_DURATION_MIN}.`,
    );
  }

  /**
   * RESCHEDULING (new start) AND CHANGING THE LENGTH (new duration) ARE THE SAME QUESTION:
   * how much of the schedule this appointment takes, starting when.
   */
  if (input.starts_at || input.duration_minutes !== undefined) {
    const newStart = input.starts_at ? new Date(input.starts_at) : new Date(atual.starts_at as string);
    const { data: eventType } = await supabase
      .from("calendar_event_types")
      .select("id, duration_minutes, service_enabled")
      .eq("organization_id", ctx.organization_id)
      .eq("id", (atual.event_type_id as string | null) ?? "")
      .maybeSingle();
    if (!eventType) {
      throw new ApiError(404, "not_found", undefined, ctx.requestId, "This appointment's type no longer exists.");
    }

    // In a SERVICE the length is the published calendar's — the SAME refusal as
    // creation. It isn't zeal:
    if (input.duration_minutes !== undefined && (eventType.service_enabled || atual.service_occurrence_id)) {
      throw new ApiError(
        422,
        "agenda_duracao_do_servico",
        undefined,
        ctx.requestId,
        "For this service the duration is set in the service's calendar and doesn't change through the appointment.",
      );
    }

    /** THE LENGTH OF THE BLOCK THAT ALREADY EXISTS — it travels with the reschedule. */
    const currentDurationMin = blockDuration(
      atual.starts_at as string,
      atual.ends_at as string | null,
      Number(eventType.duration_minutes),
    );
    // The screen's choice beats what the block had; absent, the block is the rule.
    const blockDurationMin = input.duration_minutes ?? currentDurationMin;
    const newEnd = new Date(newStart.getTime() + blockDurationMin * 60_000);

    // ⚠️ THE APPOINTMENT ITSELF OCCUPIES ITS OWN TIME. Rescheduling to the same
    // instant, with the same length, is a no-op — without this guard it would see itself …
    const sameStart = new Date(atual.starts_at as string).getTime() === newStart.getTime();
    const sameDuration = blockDurationMin === currentDurationMin;
    if (!sameStart || !sameDuration) {
      // RESCHEDULING follows the same asymmetry as booking (`requireFreeTime`):
      if (atual.service_occurrence_id) {
        await updateServiceSources(ctx.actor.type === "user" ? createAdminClient() : supabase, ctx.organization_id, eventType.id, atual.owner_user_id as string | null);
        if (input.starts_at) changes.starts_at = newStart.toISOString();
      } else {
      const availability = await requireFreeTime(supabase, ctx, {
        eventTypeId: eventType.id,
        donoId: atual.owner_user_id as string,
        inicio: newStart,
        fim: newEnd,
        // The grid checks the block size THIS appointment will have —
        // the new duration, when it came; otherwise, the one it already had.
        duracaoMin: blockDurationMin,
        ignorarAgendamentoId: atual.id as string,
      });
      // The START is only rewritten when the request brought a start: changing only the length
      // isn't rescheduling.
      if (input.starts_at) {
        changes.starts_at = newStart.toISOString();
        changes.time_zone = availability.fusoDaRegra;
      }
      changes.ends_at = newEnd.toISOString();
      }
      if (input.starts_at) transition = "rescheduled";
    }
  }

  if (input.status && input.status !== atual.status) {
    // ⚠️ OUTCOME IS ABOUT THE PAST. `completed` and `no_show` answer "what
    // happened?", and in an appointment that hasn't started yet nothing happened.
    if (
      (input.status === "completed" || input.status === "no_show") &&
      new Date(atual.starts_at as string).getTime() > Date.now()
    ) {
      throw new ApiError(
        422,
        "agenda_ainda_nao_aconteceu",
        undefined,
        ctx.requestId,
        "This appointment hasn't started yet — you can't record whether the person showed up or not. If they let you know they're not coming, cancel it instead of marking a no-show.",
      );
    }
    changes.status = input.status;
    // Rescheduling wins: if both came, the timeline news is the reschedule.
    transition = transition ?? input.status;
  }

  if (Object.keys(changes).length === 0) return { id: atual.id, inalterado: true };

  const saved = await alteraComRevisao(supabase,ctx,input.id,input.revision ?? Number(atual.revision),changes);

  if (transition) {
    await closeTheLoop(supabase, ctx, {
      appointmentId: atual.id as string,
      contactId: (atual.contact_id as string | null) ?? null,
      atividade: transitionActivity(atual.status as PreviousStatus, transition),
      gatilho: transitionTrigger(atual.status as PreviousStatus, transition),
      transicao: transition,
      fusoDoCompromisso: String(saved.time_zone),
      nomeDoTipo: await appointmentTypeName(supabase, ctx, atual.event_type_id as string | null),
      outcome: {revision:saved.revision,source_kind:saved.outcome_source_kind,message_id:saved.outcome_message_id,recorded_at:saved.outcome_recorded_at},
    });

    void audit({action: transition === "rescheduled" ? "agenda.appointment_rescheduled" : transition === "completed" || transition === "no_show" ? "agenda.appointment_outcome_recorded" : "agenda.appointment_updated",
      actorUserId:ctx.actor.type === "user" ? ctx.actor.id : null,organizationId:ctx.organization_id,
      resourceType:"calendar_appointment",resourceId:input.id,requestId:ctx.requestId,
      metadata:{status:saved.status,revision:saved.revision,outcome_source_kind:saved.outcome_source_kind,outcome_message_id:saved.outcome_message_id}});

  }

  // The slot held by the waiting list can be confirmed through any calendar
  // door (screen, `crm_confirm_appointment`): the enrollment closes here, in one place.
  if (String(saved.status ?? "") === "confirmed" && String(atual.status) !== "confirmed") {
    await closeConfirmedWaitlistOffer({ organizationId: ctx.organization_id, appointmentId: input.id });
  }

  if (!transition) void audit({action:"agenda.appointment_updated",actorUserId:ctx.actor.type==="user"?ctx.actor.id:null,
    organizationId:ctx.organization_id,resourceType:"calendar_appointment",resourceId:input.id,requestId:ctx.requestId,
    metadata:{revision:saved.revision,confirmation_next_at:saved.confirmation_next_at}});
  return saved as Record<string, unknown>;
}

/**
 * Really cancels (status), doesn't delete the row: the history of what was booked
 * and unbooked is what lets the Radar tell a lead who gave up from a lead who …
 */
export async function cancelAppointmentHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: CancelAppointmentInput,
): Promise<Record<string, unknown>> {
  const atual = await requireAppointment(supabase, ctx, input.id, [
    "id",
    "revision",
    // `owner_user_id` came with the "colleagues' calendars" option (migration 0343,
    // issue #978): it's the column the refusal reads.
    "owner_user_id",
    "contact_id",
    "event_type_id",
    "status",
    "time_zone",
  ]);

  await requireAppointmentOwner(supabase, ctx, atual);

  // Idempotent: cancelling what is already cancelled returns the state, not an error —
  // the caller wanted the appointment unbooked, and it is.
  if (input.revision !== undefined && input.revision !== Number(atual.revision)) throw new ApiError(409,"conflict",undefined,ctx.requestId,"The appointment changed. Reload before confirming.");
  if (atual.status === "cancelled") {
    return { id: atual.id, status: "cancelled", ja_estava: true };
  }

  const saved = await alteraComRevisao(supabase,ctx,input.id,input.revision ?? Number(atual.revision),{
    status:"cancelled",cancellation_reason:input.reason,
  });

  await closeTheLoop(supabase, ctx, {
    appointmentId: atual.id as string,
    contactId: (atual.contact_id as string | null) ?? null,
    atividade: transitionActivity(atual.status as PreviousStatus, "cancelled"),
    gatilho: transitionTrigger(atual.status as PreviousStatus, "cancelled"),
    transicao: "cancelled",
    fusoDoCompromisso: atual.time_zone as string,
    nomeDoTipo: await appointmentTypeName(supabase, ctx, atual.event_type_id as string | null),
  });

  void audit({
    action: "agenda.appointment_cancelled",
    actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
    organizationId: ctx.organization_id,
    resourceType: "calendar_appointment",
    resourceId: atual.id as string,
    requestId: ctx.requestId,
    metadata: { reason: input.reason },
  });

  // The slot opened: with the waiting-list module on, it moves along now,
  // not in a sweep minutes later. `aposVagaLiberada` doesn't throw.
  await afterSlotReleased({
    organizationId: ctx.organization_id,
    appointmentId: atual.id as string,
    agora: new Date(),
  });

  return saved as Record<string, unknown>;
}

/** The appointment, or 404 — always with the organization filter. */
/** THE APPOINTMENT TYPE'S NAME — read from the row, never typed here. */
async function appointmentTypeName(
  supabase: SB,
  ctx: HandlerCtx,
  eventTypeId: string | null,
): Promise<string> {
  if (!eventTypeId) return GENERIC_TYPE_NAME;
  const { data } = await supabase
    .from("calendar_event_types")
    .select("name")
    .eq("organization_id", ctx.organization_id)
    .eq("id", eventTypeId)
    .maybeSingle();
  const typeName = (data as { name?: string | null } | null)?.name;
  // The type deleted after the appointment is the only path here. A failed
  // read MUST NOT undo a cancellation already written.
  return typeName?.trim() ? typeName : GENERIC_TYPE_NAME;
}

async function requireAppointment(
  supabase: SB,
  ctx: HandlerCtx,
  id: string,
  columns: string[],
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase
    .from("calendar_appointments")
    .select([...new Set([...columns, "service_occurrence_id", "service_block"])].join(", "))
    .eq("organization_id", ctx.organization_id)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  if (!data) {
    throw new ApiError(404, "not_found", undefined, ctx.requestId, "Appointment not found.");
  }
  const row = data as unknown as Record<string, unknown>;
  if (row.service_block) throw new ApiError(403, "forbidden", undefined, ctx.requestId, "Manage this block in Calendar Settings, with its scope stated explicitly.");
  return row;
}

/** Who can book OUTSIDE the schedule grid. */
export function canBookOutsideWorkingHours(actor: Actor): boolean {
  return actor.type === "user";
}

/**
 * HOW LONG THE EXISTING BLOCK LASTS, in minutes — the length that
 * rescheduling carries along (issue #3709).
 */
function blockDuration(startISO: string, endISO: string | null, defaultMin: number): number {
  if (!endISO) return defaultMin;
  const minutes = Math.round((new Date(endISO).getTime() - new Date(startISO).getTime()) / 60_000);
  return isSelectedDurationValid(minutes) ? minutes : defaultMin;
}

/** Can the requested time be booked by WHOEVER is asking? */
async function requireFreeTime(
  supabase: SB,
  ctx: HandlerCtx,
  args: {
    eventTypeId: string;
    donoId: string;
    inicio: Date;
    fim: Date;
    /**
     * The length this request needs free, in minutes — the same as
     * `fim - inicio`, when the caller wants the grid calculated for it.
     */
    duracaoMin?: number;
    /** The appointment being rescheduled: it occupies the time it LEAVES, not the DESTINATION one. */
    ignorarAgendamentoId?: string;
  },
): Promise<{ fusoDaRegra: string }> {
  const availability = await organizationAvailableSlots(supabase, ctx.organization_id, {
    eventTypeId: args.eventTypeId,
    ownerUserId: args.donoId,
    de: args.inicio,
    ate: args.fim,
    agora: new Date(),
    ignorarAgendamentoId: args.ignorarAgendamentoId,
    duracaoMin: args.duracaoMin ?? null,
  });

  if (!availability.ok) {
    const { status, code } = CODIGO_DA_RECUSA[availability.codigo];
    throw new ApiError(status, code, undefined, ctx.requestId, availability.motivoParaOperador);
  }
  if (!availability.publicouHorarios) {
    throw new ApiError(
      422,
      "agenda_fora_da_jornada",
      undefined,
      ctx.requestId,
      "This team member hasn't published business hours yet.",
    );
  }

  const foraDaGrade = canBookOutsideWorkingHours(ctx.actor);
  if (foraDaGrade) {
    await requireNoOverlap(supabase, ctx, args);
  } else if (!availability.slots.some((s) => s.inicio.getTime() === args.inicio.getTime())) {
    throw new ApiError(
      422,
      "agenda_horario_indisponivel",
      undefined,
      ctx.requestId,
      "This time isn't available. Check the open times and choose another one.",
    );
  }
  return { fusoDaRegra: availability.fusoDaRegra };
}

/**
 * The fit doesn't cross the owner's REAL OCCUPANCY — the half of the grid that holds
 * for everyone.
 */
async function requireNoOverlap(
  supabase: SB,
  ctx: HandlerCtx,
  args: { donoId: string; inicio: Date; fim: Date; ignorarAgendamentoId?: string },
): Promise<void> {
  const busy = await collectBusyTimes(supabase, ctx.organization_id, {
    donoId: args.donoId,
    de: args.inicio,
    ate: args.fim,
    ignorarAgendamentoId: args.ignorarAgendamentoId,
  });
  if (!busy.ok) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, "Couldn't check the calendar.");
  }
  const requestedRange = { inicio: args.inicio.getTime(), fim: args.fim.getTime() };
  const cruza = busy.ocupados.some((o) => overlaps(o.inicio.getTime(), o.fim.getTime(), requestedRange));
  if (cruza) {
    throw new ApiError(
      422,
      "agenda_horario_indisponivel",
      undefined,
      ctx.requestId,
      "This time is already taken on the agent's calendar — by another appointment or by Google Calendar.",
    );
  }
}

/** `Actor` → the vocabulary of `calendar_appointments.created_by_kind`. */
function authorForCreation(actor: Actor): string {
  if (actor.type === "user") return "user";
  if (actor.type === "api_token") return "system";
  return "ai";
}

/** Link and activity in the same flow as the mutation. */
async function closeTheLoop(
  supabase: SB,
  ctx: HandlerCtx,
  args: {
    appointmentId: string;
    contactId: string | null;
    atividade: string | null;
    /** Automation trigger, or `null` when the transition isn't news for a rule. */
    gatilho: string | null;
    transicao: Transition;
    fusoDoCompromisso: string;
    nomeDoTipo: string;
    outcome?: Record<string,unknown>;
  },
): Promise<void> {
  // Google pending state is derived from the publishable revision; it emits no event without a consumer.

  // The automation trigger, BEFORE any early-return. It doesn't depend on
  // there being an open deal:
  const leadId = args.contactId ? await activeLeadForContact(supabase, ctx, args.contactId) : null;

  if (args.gatilho) {
    // The rows the notice body carries (#1612): the time, the status, the
    // place and the type.
    const appointment = await appointmentForNotice(supabase, ctx, args.appointmentId);
    const eventType = appointment?.event_type_id
      ? await appointmentType(supabase, ctx, appointment.event_type_id)
      : null;
    const leadIds = await appointmentLeadIds(supabase, ctx, args.appointmentId, leadId);

    const { error } = await supabase.rpc("emit_event", {
      p_organization_id: ctx.organization_id,
      p_event_type: args.gatilho,
      p_entity_kind: ENTIDADE_DO_AGENDAMENTO,
      p_entity_id: args.appointmentId,
      p_payload: noticePayload({
        appointmentId: args.appointmentId,
        contactId: args.contactId,
        transicao: args.transicao,
        fuso: args.fusoDoCompromisso,
        nomeDoTipo: args.nomeDoTipo,
        compromisso: appointment,
        tipo: eventType,
        leadIds,
        // Who made THIS change — the same rule as the `created_by_kind` column.
        autor: authorForCreation(ctx.actor),
      }),
      // `request_id` without the `rule:` prefix on purpose: it correlates with the
      // audit log and does NOT trip the engine's anti-loop, which only blocks what a …
      p_metadata: { request_id: ctx.requestId },
    });
    if (error) {
      logger.error("[agenda] gatilho de automação não foi emitido", {
        appointment_id: args.appointmentId,
        organization_id: ctx.organization_id,
        gatilho: args.gatilho,
        error: error.message,
      });
    }
  }

  // ⚠️ BEFORE the `!args.atividade` early-return. Confirming a pending
  // appointment is `atividade:
  if (leadId) {
    await moveLeadToSchedulingStage(supabase, {
      organizationId: ctx.organization_id,
      leadId,
      transicao: args.transicao,
    }).catch((err) => {
      logger.error("[agenda] mirror de estágio falhou", {
        lead_id: leadId,
        organization_id: ctx.organization_id,
        transicao: args.transicao,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  if (!args.atividade) return;

  if (!leadId) {
    if (args.contactId) {
      await recordActivityFailure(supabase, {
        organizationId: ctx.organization_id,
        // Without a deal there's no anchor; the contact is what is known, and it goes in
        // place of the id so the alert isn't silent about WHO was left untracked.
        leadId: args.contactId,
        tipo: args.atividade,
        origem: "calendar (no open deal to anchor it)",
        erro: undefined,
      });
    }
    return;
  }

  await supabase.from("crm_lead_links").insert({
    organization_id: ctx.organization_id,
    lead_id: leadId,
    target_kind: ALVO_DE_VINCULO_DO_AGENDAMENTO,
    target_id: args.appointmentId,
    link_kind: VINCULO_DE_AGENDAMENTO,
    created_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
  });

  await emitLeadActivity(supabase, {
    organizationId: ctx.organization_id,
    leadId,
    contactId: args.contactId,
    type: args.atividade as never,
    sourceModule: "agenda",
    sourceId: args.appointmentId,
    actor: ctx.actor,
    reason: `${args.nomeDoTipo} — ${args.atividade}`,
    payload: args.outcome ? {outcome:args.outcome} : {},
    // ⚠️ `sync` doesn't exist in `actor_kind`'s CHECK; `autorParaTimeline` maps it.
    actorKind: actorForTimeline(ctx.actor.type),
  } as never);
}

/**
 * The cut of the row that the notice body carries (#1612) — read AFTER the
 * write, with the organization filter of the rest of the handler.
 */
 async function appointmentForNotice(
   supabase: SB,
   ctx: HandlerCtx,
   appointmentId: string,
 ): Promise<AppointmentSlice | null> {
   const { data } = await supabase
     .from("calendar_appointments")
     .select("starts_at, ends_at, status, location_kind, event_type_id")
     .eq("organization_id", ctx.organization_id)
     .eq("id", appointmentId)
     .maybeSingle();
   return (data as AppointmentSlice | null) ?? null;
 }

  /** The appointment TYPE — `slug` and `name` from `calendar_event_types`. */
 async function appointmentType(
   supabase: SB,
   ctx: HandlerCtx,
   eventTypeId: unknown,
 ): Promise<AppointmentServiceType | null> {
   if (typeof eventTypeId !== "string" || !eventTypeId) return null;
   const { data } = await supabase
     .from("calendar_event_types")
     .select("slug, name")
     .eq("organization_id", ctx.organization_id)
     .eq("id", eventTypeId)
     .maybeSingle();
   return (data as AppointmentServiceType | null) ?? null;
 }

  /** The appointment's deals, in `lead_ids` (#1612). */
 async function appointmentLeadIds(
   supabase: SB,
   ctx: HandlerCtx,
   appointmentId: string,
   activeLead: string | null,
 ): Promise<string[]> {
   const { data } = await supabase
     .from("crm_lead_links")
     .select("lead_id")
     .eq("organization_id", ctx.organization_id)
     .eq("target_kind", ALVO_DE_VINCULO_DO_AGENDAMENTO)
     .eq("target_id", appointmentId);

   const linked = (Array.isArray(data) ? data : [])
     .map((row) => (row as { lead_id?: unknown }).lead_id)
     .filter((id): id is string => typeof id === "string" && !!id);
   const all = activeLead ? [...linked, activeLead] : linked;
   // No duplicates: the link and the active deal are usually the SAME deal, and a
   // list with the id twice makes the receiver add up two systems of the same lead.
   return all.filter((id, i) => all.indexOf(id) === i);
 }

  /** The contact's active deal — by the SAME rule as the rest of the product. */
async function activeLeadForContact(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<string | null> {
  const [{ data: candidates }, { data: padrao }] = await Promise.all([
    supabase
      .from("crm_leads")
      .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
      .eq("organization_id", ctx.organization_id)
      .eq("contact_id", contactId),
    supabase
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", ctx.organization_id)
      .eq("is_default", true)
      .eq("is_archived", false)
      .maybeSingle(),
  ]);

  const route = resolveActiveLeadForContact((candidates ?? []) as LeadCandidate[], {
    defaultPipelineId: (padrao as { id: string } | null)?.id ?? null,
  });
  return route.routed ? route.leadId : null;
}

async function alteraComRevisao(supabase:SB,ctx:HandlerCtx,id:string,revision:number,patch:Record<string,unknown>):Promise<Record<string,unknown>> {
  await guardServiceEffect();
  const execution = serviceExecution();
  const {data,error}=await supabase.rpc("fn_appointment_change",{p_org:ctx.organization_id,p_id:id,p_revision:revision,p_patch:{...patch,...(execution ? {_service_execution:execution} : {})}});
  // Preserve upstream PT409 and the backward-compatible 40001 conflict mapping.
  const isConflict=error?.code === "PT409" || error?.code === "40001";
  if(error) throw new ApiError(isConflict ? 409 : error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 422,
    isConflict ? "conflict" : error.code === "42501" ? "forbidden" : error.code === "P0002" ? "not_found" : "validation_failed",undefined,ctx.requestId,
    isConflict ? "This appointment changed. Refresh the details before confirming again." : error.message.includes("service_human_confirmation_required") ? "Confirmation of this service depends on the team. The booking keeps waiting." : "Couldn't change this appointment. Check the attendance, the time and the linked message.");
  const row = data as Record<string,unknown>;
  return row.service_occurrence_id ? serviceReceipt(row) : row;
}
