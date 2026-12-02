/**
 * Reatividade do follow-up (Task 5.2, onda 5) — a peça que faz enrollments
 * REAGIREM a inbound, STOP/opt-out e handoff humano (abrir/fechar).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { inboundEhDestaPergunta } from "@/lib/followup/aplicar-inbound";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { EnrollmentPatch } from "./engine";
import { triggerConfigSchema } from "./api-schemas";
import { atorDoProprioFluxo } from "./saida-da-etapa";
import type { EnrollmentOutcome, EnrollmentStatus } from "./node-handlers";
import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";


export const RESUME_GRACE_MS = 30 * 60_000;


export const LIVE_STATUSES: readonly EnrollmentStatus[] = ["active", "waiting_reply", "paused_handoff"];

/** O opt-out alcança o dormente também — e a pausa manual. */
const STATUS_REACHED_BY_OPT_OUT: readonly EnrollmentStatus[] = [
  ...LIVE_STATUSES,
  "dormente",
  "coletando",
  "paused_manual",
];

export interface LiveEnrollmentRef {
  id: string;
  status: EnrollmentStatus;
  current_node_id: string;
  steps_taken: number;
  pointer_id: string;
  handoff_policy: "pause" | "cancel" | "allow";

  trigger_config: unknown;

  updated_at?: string;
}


export interface ReactivityAdminClient {
  loadConversationContactId(orgId: string, conversationId: string): Promise<string | null>;
  loadContactBlocked(orgId: string, contactId: string): Promise<boolean>;
  /** Spec 21 (caminho 4): o inbound de pessoal cancela tudo, como o STOP. */
  loadContactPersonal?(orgId: string, contactId: string): Promise<boolean>;
  /**
   * `statuses` existe só para o ramo de opt-out, que precisa alcançar o
   * `dormente`.
   */
  loadLiveEnrollmentsForContact(
    orgId: string,
    contactId: string,
    statuses?: readonly EnrollmentStatus[],
  ): Promise<LiveEnrollmentRef[]>;
  insertEnrollmentEvent(event: {
    organization_id: string;
    enrollment_id: string;
    node_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<{ inserted: boolean }>;
  updateEnrollment(id: string, orgId: string, patch: EnrollmentPatch): Promise<void>;

  moverCardAoResponder?(input: {
    organization_id: string;
    enrollment_id: string;
    contact_id: string;

    etapa_de_origem: string;
    etapa_de_destino: string;
  }): Promise<ResultadoDaMudancaDeEtapa>;

  agoraNoBanco(): Promise<string>;
}

export interface ReactivitySummary {
  matched: boolean;
  reacted: number;
}

function parseCancelOnReply(raw: unknown): boolean {
  const parsed = triggerConfigSchema.safeParse(raw);
  if (!parsed.success) return false;


  if (parsed.data.kind === "appointment_no_show") return parsed.data.cancel_on_reply ?? true;
  return parsed.data.cancel_on_reply ?? false;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}


export type ResultadoDaMudancaDeEtapa =
  | { ok: true }
  | { ok: false; motivo: "sem_negocio_na_etapa" | "recusado"; erro?: string };


export const EVENTO_DE_MUDANCA_AO_RESPONDER = "move_to_stage_on_reply";

export const EVENTO_DE_MUDANCA_FALHOU = "move_to_stage_on_reply_failed";


function changeToReply(raw: unknown): { origem: string; destino: string } | null {
  const parsed = triggerConfigSchema.safeParse(raw);
  if (!parsed.success || parsed.data.kind !== "stage_change") return null;
  const destination = parsed.data.move_to_stage_on_reply;
  if (!destination) return null;
  return { origem: parsed.data.params.stage_id, destino: destination };
}


async function moveCardToReply(
  db: ReactivityAdminClient,
  row: EventRow,
  e: LiveEnrollmentRef,
  contactId: string,
  change: { origem: string; destino: string },
): Promise<boolean> {
  const writer = db.moverCardAoResponder;
  if (!writer) return false;

  const keyLocal = `reactivity:${row.id}:${e.id}:move_to_stage`;
  const { inserted } = await db.insertEnrollmentEvent({
    organization_id: row.organization_id,
    enrollment_id: e.id,
    node_id: e.current_node_id,
    event_type: EVENTO_DE_MUDANCA_AO_RESPONDER,
    payload: { de_stage_id: change.origem, para_stage_id: change.destino },
    idempotency_key: keyLocal,
  });
  if (!inserted) return false;

  let result: ResultadoDaMudancaDeEtapa;
  try {
    result = await writer({
      organization_id: row.organization_id,
      enrollment_id: e.id,
      contact_id: contactId,
      etapa_de_origem: change.origem,
      etapa_de_destino: change.destino,
    });
  } catch (err) {
    result = { ok: false, motivo: "recusado", erro: err instanceof Error ? err.message : String(err) };
  }
  if (result.ok) return true;



  try {
    await db.insertEnrollmentEvent({
      organization_id: row.organization_id,
      enrollment_id: e.id,
      node_id: e.current_node_id,
      event_type: EVENTO_DE_MUDANCA_FALHOU,
      payload: {
        para_stage_id: change.destino,
        motivo: result.motivo,
        ...(result.erro ? { erro: result.erro } : {}),
      },
      idempotency_key: `${keyLocal}:falha`,
    });
  } catch {
    /* perder o registro não pode impedir a reação — o log do dreno já tem a
       linha do erro do escritor quando ele lançou. */
  }
  return false;
}

/**
 * Grava o evento de auditoria (idempotente por `idempotencyKey`) e — só se
 * for a 1ª aplicação — o patch do enrollment.
 */
async function applyStep(
  db: ReactivityAdminClient,
  orgId: string,
  enrollment: Pick<LiveEnrollmentRef, "id" | "current_node_id">,
  idempotencyKey: string,
  eventType: string,
  eventPayload: Record<string, unknown>,
  patch: EnrollmentPatch,
): Promise<boolean> {
  const { inserted } = await db.insertEnrollmentEvent({
    organization_id: orgId,
    enrollment_id: enrollment.id,
    node_id: enrollment.current_node_id,
    event_type: eventType,
    payload: eventPayload,
    idempotency_key: idempotencyKey,
  });
  if (!inserted) return false;
  await db.updateEnrollment(enrollment.id, orgId, patch);
  return true;
}

function cancelPatch(clock: () => Date, outcome: EnrollmentOutcome, cancelReason: string): EnrollmentPatch {
  return {
    status: "cancelled",
    outcome,
    cancel_reason: cancelReason,
    next_eval_at: null,
    claimed_until: null,
    completed_at: clock().toISOString(),
    updated_at: clock().toISOString(),
  };
}

async function cancelAll(
  db: ReactivityAdminClient,
  orgId: string,
  eventLogRowId: string,
  enrollments: LiveEnrollmentRef[],
  outcome: EnrollmentOutcome,
  cancelReason: string,
  eventType: string,
  clock: () => Date,
): Promise<number> {
  let reacted = 0;
  for (const e of enrollments) {
    const key = `reactivity:${eventLogRowId}:${e.id}:${eventType}`;
    const applied = await applyStep(db, orgId, e, key, eventType, { reason: cancelReason }, cancelPatch(clock, outcome, cancelReason));
    if (applied) reacted++;
  }
  return reacted;
}




export type OpcoesDaReatividade = { semAcordar?: boolean };

async function reactToInbound(
  db: ReactivityAdminClient,
  clock: () => Date,
  row: EventRow,
  options: OpcoesDaReatividade = {},
): Promise<ReactivitySummary> {
  const contactId = strOrNull(row.payload.contact_id);
  if (!contactId) return { matched: false, reacted: 0 };

  const isBlocked = await db.loadContactBlocked(row.organization_id, contactId);


  const isPersonal = (await db.loadContactPersonal?.(row.organization_id, contactId)) ?? false;
  // Carrega JÁ com o dormente: o ramo de opt-out abaixo precisa alcançá-lo, e
  // uma segunda consulta só para o caso bloqueado pagaria uma ida ao banco em …
  const live = await db.loadLiveEnrollmentsForContact(
    row.organization_id,
    contactId,
    STATUS_REACHED_BY_OPT_OUT,
  );

  if (isPersonal) {
    const reacted = await cancelAll(db, row.organization_id, row.id, live, "opted_out", "pessoal", "reactivity_personal", clock);
    return { matched: true, reacted };
  }

  if (isBlocked) {
    // STOP/opt-out (a regex já rodou em lib/waha/ingest.ts e setou is_blocked
    // ANTES de emitir este evento, na mesma request — ver header do arquivo). …
    const reacted = await cancelAll(db, row.organization_id, row.id, live, "opted_out", "stop_keyword", "reactivity_opted_out", clock);
    return { matched: true, reacted };
  }



  const waitingReply = live.filter((e) => e.status === "waiting_reply");
  const waitActive = live.filter((e) => e.status === "active");
  let reacted = 0;
  for (const e of waitingReply) {


    if (!options.semAcordar) {
      const changeLocal = changeToReply(e.trigger_config);
      if (changeLocal && (await moveCardToReply(db, row, e, contactId, changeLocal))) reacted++;
    }

    if (parseCancelOnReply(e.trigger_config)) {
      const key = `reactivity:${row.id}:${e.id}:reactivity_replied`;
      const applied = await applyStep(
        db,
        row.organization_id,
        e,
        key,
        "reactivity_replied",
        { reason: "cancel_on_reply" },
        cancelPatch(clock, "replied", "cancel_on_reply"),
      );
      if (applied) reacted++;
      continue;
    }



    if (options.semAcordar) continue;
    if (await wakeByInbound(db, clock, row, e)) reacted++;
  }


  for (const e of waitActive) {


    if (!options.semAcordar) {
      const changeLocal2 = changeToReply(e.trigger_config);
      if (changeLocal2 && (await moveCardToReply(db, row, e, contactId, changeLocal2))) reacted++;
    }

    if (parseCancelOnReply(e.trigger_config)) {
      const key = `reactivity:${row.id}:${e.id}:reactivity_replied`;
      const applied = await applyStep(
        db,
        row.organization_id,
        e,
        key,
        "reactivity_replied",
        { reason: "cancel_on_reply" },
        cancelPatch(clock, "replied", "cancel_on_reply"),
      );
      if (applied) reacted++;
      continue;
    }



    if (options.semAcordar) continue;
    if (await wakeByInbound(db, clock, row, e)) reacted++;
  }
  return { matched: true, reacted };
}

async function wakeByInbound(
  db: ReactivityAdminClient,
  _clock: () => Date,
  row: EventRow,
  e: LiveEnrollmentRef,
): Promise<boolean> {


  const sentIn = strOrNull(row.payload.sent_at) ?? row.created_at ?? null;
  if (sentIn && e.updated_at && !inboundEhDestaPergunta(sentIn, e.updated_at)) {
    return false;
  }
  const wakeKey = `${e.current_node_id}:${e.steps_taken}:wake`;
  const now = await db.agoraNoBanco();
  return applyStep(
    db,
    row.organization_id,
    e,
    wakeKey,
    "inbound_woke",
    {},


    { next_eval_at: now },
  );
}




async function reactToHandoffOpen(
  db: ReactivityAdminClient,
  clock: () => Date,
  row: EventRow,
): Promise<ReactivitySummary> {
  const conversationId = strOrNull(row.payload.conversation_id);
  if (!conversationId) return { matched: false, reacted: 0 };

  const contactId =
    strOrNull(row.payload.contact_id) ?? (await db.loadConversationContactId(row.organization_id, conversationId));
  if (!contactId) return { matched: true, reacted: 0 };

  const live = await db.loadLiveEnrollmentsForContact(row.organization_id, contactId);
  let reacted = 0;
  for (const e of live) {
    if (e.handoff_policy === "allow") continue;

    if (e.handoff_policy === "cancel") {
      const key = `reactivity:${row.id}:${e.id}:reactivity_handoff_cancel`;
      const applied = await applyStep(
        db,
        row.organization_id,
        e,
        key,
        "reactivity_handoff_cancel",
        { reason: "handoff_triggered" },
        cancelPatch(clock, "handoff", "handoff_triggered"),
      );
      if (applied) reacted++;
      continue;
    }



    const key = `reactivity:${row.id}:${e.id}:handoff_paused`;
    const applied = await applyStep(
      db,
      row.organization_id,
      e,
      key,
      "handoff_paused",
      { prior_status: e.status },
      { status: "paused_handoff", next_eval_at: null, claimed_until: null, updated_at: clock().toISOString() },
    );
    if (applied) reacted++;
  }
  return { matched: true, reacted };
}




async function reactToHandoffClose(
  db: ReactivityAdminClient,
  clock: () => Date,
  row: EventRow,
): Promise<ReactivitySummary> {
  const conversationId = strOrNull(row.payload.conversation_id);
  const contactId =
    strOrNull(row.payload.contact_id) ??
    (conversationId ? await db.loadConversationContactId(row.organization_id, conversationId) : null);
  if (!contactId) return { matched: false, reacted: 0 };

  const live = await db.loadLiveEnrollmentsForContact(row.organization_id, contactId);
  const paused = live.filter((e) => e.status === "paused_handoff");
  let reacted = 0;
  for (const e of paused) {
    const key = `reactivity:${row.id}:${e.id}:handoff_resumed`;
    const nextEvalAt = new Date(clock().getTime() + RESUME_GRACE_MS).toISOString();
    const applied = await applyStep(
      db,
      row.organization_id,
      e,
      key,
      "handoff_resumed",
      {},
      { status: "active", next_eval_at: nextEvalAt, claimed_until: null, updated_at: clock().toISOString() },
    );
    if (applied) reacted++;
  }
  return { matched: true, reacted };
}


export async function applyReactivityEvent(
  db: ReactivityAdminClient,
  clock: () => Date,
  row: EventRow,
  optionsLocal: OpcoesDaReatividade = {},
): Promise<ReactivitySummary> {
  switch (row.event_type) {
    case "message.received":
      return reactToInbound(db, clock, row, optionsLocal);
    case "ai.handoff_triggered":
      return reactToHandoffOpen(db, clock, row);
    case "ai.handoff_resolved":
      return reactToHandoffClose(db, clock, row);
    default:
      return { matched: false, reacted: 0 };
  }
}

// Adapter de produção: `ReactivityAdminClient` sobre o `SupabaseClient` real
// (service role) — usado por `reactivity.handler.ts` dentro da rota de cron …

export function createSupabaseReactivityClient(admin: SupabaseClient): ReactivityAdminClient {
  return {
    async loadConversationContactId(orgId, conversationId) {
      const { data, error } = await admin
        .from("conversations")
        .select("contact_id")
        .eq("id", conversationId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.contact_id ?? null;
    },
    async loadContactBlocked(orgId, contactId) {
      const { data, error } = await admin
        .from("contacts")
        .select("is_blocked")
        .eq("id", contactId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.is_blocked ?? false;
    },
    async loadContactPersonal(orgId, contactId) {
      const { data, error } = await admin
        .from("contacts")
        .select("is_personal")
        .eq("id", contactId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { is_personal?: boolean } | null)?.is_personal ?? false;
    },
    async loadLiveEnrollmentsForContact(orgId, contactId, statuses = LIVE_STATUSES) {
      const ids = await idsDoContatoEGemeos(admin, orgId, contactId);
      const { data: enrollments, error } = await admin
        .from("followup_enrollments")
        .select("id, status, current_node_id, steps_taken, pointer_id, updated_at")
        .eq("organization_id", orgId)
        .in("contact_id", ids)
        .in("status", statuses);
      if (error) throw new Error(error.message);
      if (!enrollments?.length) return [];

      const pointerIds = [...new Set(enrollments.map((e) => e.pointer_id))];
      const { data: pointers, error: pErr } = await admin
        .from("followup_flow_pointers")
        .select("id, handoff_policy, trigger_config")
        .eq("organization_id", orgId)
        .in("id", pointerIds);
      if (pErr) throw new Error(pErr.message);
      const byPointer = new Map((pointers ?? []).map((p) => [p.id, p]));

      return enrollments.map((e) => {
        const p = byPointer.get(e.pointer_id);
        return {
          id: e.id,
          status: e.status as EnrollmentStatus,
          current_node_id: e.current_node_id,
          steps_taken: e.steps_taken,
          pointer_id: e.pointer_id,
          handoff_policy: (p?.handoff_policy as LiveEnrollmentRef["handoff_policy"]) ?? "pause",
          trigger_config: p?.trigger_config ?? null,
          updated_at: typeof e.updated_at === "string" ? e.updated_at : undefined,
        };
      });
    },
    async insertEnrollmentEvent(event) {
      const { error } = await admin.from("followup_enrollment_events").insert(event);
      if (error) {
        if (error.code === "23505") return { inserted: false };
        throw new Error(error.message);
      }
      return { inserted: true };
    },
    async updateEnrollment(id, orgId, patch) {
      const { error } = await admin.from("followup_enrollments").update(patch).eq("id", id).eq("organization_id", orgId);
      if (error) throw new Error(error.message);
    },

    async moverCardAoResponder(input) {
      const { data: lead, error } = await admin
        .from("crm_leads")
        .select("id")
        .eq("organization_id", input.organization_id)
        .eq("contact_id", input.contact_id)
        .eq("stage_id", input.etapa_de_origem)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!lead) return { ok: false, motivo: "sem_negocio_na_etapa" };

      const handlerCtx: HandlerCtx = {
        organization_id: input.organization_id,
        actor: { type: "webhook_source", id: atorDoProprioFluxo(input.enrollment_id) },
        requestId: `followup:${input.enrollment_id}`,
      };
      try {
        await moveLeadHandler(admin, handlerCtx, (lead as { id: string }).id, {
          to_stage_id: input.etapa_de_destino,
        });
      } catch (err) {
        return { ok: false, motivo: "recusado", erro: err instanceof Error ? err.message : String(err) };
      }
      return { ok: true };
    },
    async agoraNoBanco() {
      const { data, error } = await admin.rpc("fn_agora" as never);
      if (error) throw new Error(`fn_agora: ${error.message}`);
      return data as unknown as string;
    },
  };
}
