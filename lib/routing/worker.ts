import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { filterOutExcludedCandidates } from "@/lib/escalacao/devolucao-ao-rodizio";
import { logger } from "@/lib/logger";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import {
  decideRouting,
  resolverRoteamentoPorNumero,
  type RegraDoNumero,
} from "@/lib/routing/decide";
import { motivoParaNaoRotear, type MotivoDoCaso } from "@/lib/routing/caso-da-conversa";
import { lerEsperaPelaIA, lerQualificacaoDaIA, prazoDaEspera } from "@/lib/routing/qualificacao-da-ia";
import { loadEligibleAttendants, InvalidRoutingChannel, InvalidRoutingSector } from "@/lib/routing/eligibles";
import { routingConfigSchema } from "@/lib/schemas/routing";

export const ROUTING_WORKER_KEY = "worker.routing.v1";
export const ROUTING_EVENT_TYPE = "conversation.routing_requested";

const DEFAULT_BATCH_SIZE = 100;

export type RoutingOutcome =
  | "assigned"
  | "skipped_manual"
  | "skipped_already_assigned"
  | "skipped_unsupported_mode"
  | "requeued_no_eligible"
  | "skipped_invalid_channel"
  | "skipped_invalid_sector"
  | "skipped_conv_missing"
  | "skipped_invalid_payload"
  | "skipped_contato_pessoal"
  | "skipped_contato_fornecedor"
  | "skipped_caso_sem_humano"
  | "waiting_ia_qualificando"
  | "assign_lost_race"
  | "error";

export interface RoutingSummary {
  batch_size: number;
  outcomes: Record<RoutingOutcome, number>;
  errors: string[];
}

interface EventOfQueue {
  id: string;
  organization_id: string;
  consumed_by: string[];
  attempts: number;
}

interface EventRow extends EventOfQueue {
  payload: Record<string, unknown>;
  metadata: Record<string, unknown> | null;
  claimed_at?: string;
}

const EMPTY_OUTCOMES = (): Record<RoutingOutcome, number> => ({
  assigned: 0,
  skipped_manual: 0,
  skipped_already_assigned: 0,
  skipped_unsupported_mode: 0,
  requeued_no_eligible: 0,
  skipped_invalid_channel: 0,
  skipped_invalid_sector: 0,
  skipped_conv_missing: 0,
  skipped_invalid_payload: 0,
  skipped_contato_pessoal: 0,
  skipped_contato_fornecedor: 0,
  skipped_caso_sem_humano: 0,
  waiting_ia_qualificando: 0,
  assign_lost_race: 0,
  error: 0,
});

export interface RoutingWorkerOptions {
  batchSize?: number;
  now?: Date;
}

export async function runRoutingWorker(opts: RoutingWorkerOptions = {}): Promise<RoutingSummary> {
  const admin = createAdminClient();
  const now = opts.now ?? new Date();
  const batchSize = Math.min(Math.max(opts.batchSize ?? DEFAULT_BATCH_SIZE, 1), 500);
  const summary: RoutingSummary = { batch_size: 0, outcomes: EMPTY_OUTCOMES(), errors: [] };

  const { data: abandoned, error: recoveryError } = await admin
    .from("event_log")
    .select("id, organization_id, updated_at")
    .eq("event_type", ROUTING_EVENT_TYPE)
    .eq("status", "processing")
    .lte("updated_at", new Date(now.getTime() - 300_000).toISOString())
    .limit(batchSize);
  if (recoveryError) {
    summary.errors.push("routing_recovery_failed");
    return summary;
  }
  for (const previous of abandoned ?? []) {
    const { error } = await admin
      .from("event_log")
      .update({ status: "pending", next_attempt_at: now.toISOString() })
      .eq("organization_id", previous.organization_id)
      .eq("id", previous.id)
      .eq("status", "processing")
      .eq("updated_at", previous.updated_at);
    if (error) summary.errors.push("routing_recovery_failed");
  }
  const { data: rawEvents, error: pullErr } = await admin
    .from("event_log")
    .select("id, organization_id, consumed_by, attempts")
    .eq("event_type", ROUTING_EVENT_TYPE)
    .eq("status", "pending")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(batchSize);

  if (pullErr) {
    summary.errors.push(`event_log_pull_failed: ${pullErr.message}`);
    return summary;
  }

  const inQueue = (rawEvents ?? []).filter(
    (e) => !(Array.isArray(e.consumed_by) && e.consumed_by.includes(ROUTING_WORKER_KEY)),
  ) as EventOfQueue[];

  for (const candidateLocal of inQueue) {
    const event = await claimEvent(candidateLocal);
    if (!event) continue;
    summary.batch_size += 1;
    try {
      const outcome = await processEvent(event, now);
      summary.outcomes[outcome] += 1;
    } catch (err) {
      summary.outcomes.error += 1;
      const detail = err instanceof Error ? err.message : String(err);
      summary.errors.push(`${event.id}:${detail}`);
      logger.error("[routing-worker] processEvent threw", {
        event_id: event.id,
        organization_id: event.organization_id,
        error: detail,
      });
      await requeueEvent(event, now, event.attempts + 1, { error: detail.slice(0, 200) });
    }
  }

  return summary;
}

async function processEvent(event: EventRow, now: Date): Promise<RoutingOutcome> {
  const admin = createAdminClient();
  const payload = event.payload ?? {};
  const orgId = strOrNull(payload.organization_id) ?? event.organization_id;
  const conversationId = strOrNull(payload.conversation_id);

  if (
    !conversationId ||
    !z.string().uuid().safeParse(conversationId).success ||
    orgId !== event.organization_id
  ) {
    await markDone(event, "skipped_invalid_payload");
    return "skipped_invalid_payload";
  }

  const { data: conv, error: convError } = await admin
    .from("conversations")
    .select(
      "id, organization_id, contact_id, channel_session_id, assigned_to_user_id, status, metadata, last_inbound_at, sector_id, bot_silenced_until, last_handoff_at, active_ai_agent_id",
    )
    .eq("id", conversationId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (convError) throw new Error(convError.message);
  if (!conv || !["open", "pending", "claimed", "ai_handling"].includes(conv.status)) {
    await markDone(event, "skipped_conv_missing");
    return "skipped_conv_missing";
  }

  const { data: contact } = await admin
    .from("contacts")
    .select("is_personal, contact_type")
    .eq("id", conv.contact_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const contactOfConversation = contact as
    | { is_personal?: boolean; contact_type?: string | null }
    | null;
  if (contactOfConversation?.is_personal === true) {
    await markDone(event, "skipped_contato_pessoal");
    return "skipped_contato_pessoal";
  }
  if (contactOfConversation?.contact_type === "fornecedor") {
    await markDone(event, "skipped_contato_fornecedor");
    return "skipped_contato_fornecedor";
  }

  const reasonOfCase = await motivoDoCasoParaRoteamento(admin, orgId, {
    id: conversationId,
    last_inbound_at: (conv as { last_inbound_at?: string | null }).last_inbound_at ?? null,
  });

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (orgError) throw new Error(orgError.message);
  if (!org) throw new Error("routing_organization_missing");
  const settings = (org?.settings ?? {}) as { routing?: unknown };
  const config = routingConfigSchema.parse(settings.routing ?? {});

  const ruleOfNumber = await carregarRegraDoNumero(admin, orgId, conv.channel_session_id);
  const effective = resolverRoteamentoPorNumero(config, ruleOfNumber);

  const alreadyAssigned = Boolean(conv.assigned_to_user_id);
  const sectorIdRaw = strOrNull(conv.sector_id);
  const sectorId = sectorIdRaw && (await isModuleEnabled(admin, "setores")) ? sectorIdRaw : null;
  const viaDestinationDefault = !alreadyAssigned && Boolean(effective.defaultAssigneeUserId)
    && (!sectorId || await ehMembroDaFila(admin, orgId, sectorId, effective.defaultAssigneeUserId as string));

  let waitByAiUntil: string | null = null;
  const minutesOfWait = ruleOfNumber?.ai_wait_minutes ?? null;
  if (
    minutesOfWait !== null &&
    !alreadyAssigned &&
    !reasonOfCase &&
    !viaDestinationDefault &&
    (effective.mode === "round_robin" || effective.mode === "load")
  ) {
    const qualifying = await lerQualificacaoDaIA(admin, orgId, {
      channel_session_id: conv.channel_session_id,
      active_ai_agent_id:
        (conv as { active_ai_agent_id?: string | null }).active_ai_agent_id ?? null,
      bot_silenced_until:
        (conv as { bot_silenced_until?: string | null }).bot_silenced_until ?? null,
      last_handoff_at: (conv as { last_handoff_at?: string | null }).last_handoff_at ?? null,
      assigned_to_user_id: conv.assigned_to_user_id ?? null,
    }, now);
    const brand = lerEsperaPelaIA(event.metadata);
    if (qualifying) {
      const deadline = prazoDaEspera(brand, now, minutesOfWait);
      if (!deadline.vencida) {
        waitByAiUntil = deadline.ate;
        event.metadata = { ...(event.metadata ?? {}), espera_pela_ia: { desde: deadline.desde } };
      } else if (!deadline.avisada && (await notifyWaitExpired(orgId, conversationId, minutesOfWait))) {
        event.metadata = {
          ...(event.metadata ?? {}),
          espera_pela_ia: { desde: deadline.desde, avisada: true },
        };
      }
    } else if (brand) {
      event.metadata = { ...(event.metadata ?? {}), espera_pela_ia: null };
    }
  }

  let eligibles: Awaited<ReturnType<typeof loadEligibleAttendants>> = [];
  if (
    !alreadyAssigned &&
    waitByAiUntil === null &&
    !viaDestinationDefault &&
    (effective.mode === "round_robin" || effective.mode === "load")
  ) {
    try {
      eligibles = await loadEligibleAttendants(admin, orgId, now, sectorId
        ? { kind: "sector", sectorId, channelSessionId: conv.channel_session_id }
        : { kind: "conversation_channel", channelSessionId: conv.channel_session_id });
    } catch (error) {
      if (error instanceof InvalidRoutingSector) {
        await notice(orgId, conversationId, "invalid_sector");
        await markDone(event, "skipped_invalid_sector");
        return "skipped_invalid_sector";
      }
      if (!(error instanceof InvalidRoutingChannel)) throw error;
      await notice(orgId, conversationId, "invalid_channel");
      await markDone(event, "skipped_invalid_channel");
      return "skipped_invalid_channel";
    }
  }

  const eligibleItems = filterOutExcludedCandidates(eligibles, conv.metadata, now.getTime());

  const action = decideRouting({
    mode: effective.mode,
    alreadyAssigned,
    eligibles: eligibleItems,
    config,
    defaultAssigneeUserId: viaDestinationDefault ? effective.defaultAssigneeUserId : null,
    attempts: event.attempts,
    now,
    motivoDoCaso: reasonOfCase,
    esperaPelaIAAte: waitByAiUntil,
  });

  switch (action.kind) {
    case "assign": {
      const schedule = viaDestinationDefault
        ? null
        : (eligibles.find((candidate) => candidate.userId === action.userId)?.scheduleSnapshot ??
          {});
      const { data: result, error } = await admin.rpc("fn_channel_routing_claim", {
        p_org: orgId,
        p_conversation: conversationId,
        p_channel: conv.channel_session_id,
        p_user: action.userId,
        p_reason: "routing",
        p_schedule: schedule,
      });
      if (error) throw new Error(`fn_channel_routing_claim: ${error.message}`);
      if (result === "already_assigned" || result === "conversation_changed") {
        await markDone(event, "assign_lost_race");
        return "assign_lost_race";
      }
      if (result !== "assigned") {
        if (
          ![
            "candidate_revoked",
            "candidate_not_allowed",
            "capacity_changed",
            "candidate_not_in_sector",
          ].includes(String(result))
        ) {
          throw new Error("routing_claim_invalid_result");
        }
        await requeueEvent(event, now, Math.min(event.attempts + 1, config.max_retries), {
          reason: result,
        });
        return "requeued_no_eligible";
      }
      const leads = await adotarLeadsDoContato(
        admin,
        orgId,
        strOrNull((conv as { contact_id?: unknown }).contact_id),
        action.userId,
      );
      await markDone(event, "assigned", {
        assigned_to_user_id: action.userId,
        leads_adotados: leads,
      });
      return "assigned";
    }
    case "skip": {
      const outcome: RoutingOutcome =
        action.reason === "manual_mode"
          ? "skipped_manual"
          : action.reason === "already_assigned"
            ? "skipped_already_assigned"
            : action.reason === "caso_aguardando_cliente" || action.reason === "caso_encerrado"
              ? "skipped_caso_sem_humano"
              : "skipped_unsupported_mode";
      if (action.reason.startsWith("unsupported_mode")) {
        logger.warn("[routing-worker] modo não suportado (post-MVP) — no-op", {
          organization_id: orgId,
          mode: config.mode,
        });
      }
      await markDone(
        event,
        outcome,
        outcome === "skipped_caso_sem_humano" ? { motivo_do_caso: action.reason } : {},
      );
      return outcome;
    }
    case "requeue": {
      if (action.attempts >= config.max_retries) await notice(orgId, conversationId, "no_eligible");
      await requeueEvent(
        event,
        now,
        action.attempts,
        { reason: "no_eligible" },
        action.nextAttemptAt,
      );
      return "requeued_no_eligible";
    }
    case "wait_ai": {
      await requeueEvent(
        event,
        now,
        event.attempts,
        { reason: "ia_qualificando" },
        action.nextAttemptAt,
      );
      return "waiting_ia_qualificando";
    }
  }
}

const TITLE_OF_WAIT_EXPIRED = "The AI didn't hand off the conversation in time";

async function notifyWaitExpired(
  orgId: string,
  conversationId: string,
  minutes: number,
): Promise<boolean> {
  const { error } = await createAdminClient().from("agent_inbox_items").insert({
    organization_id: orgId,
    kind: "routing_ia_wait_expired",
    severity: "warn",
    title: TITLE_OF_WAIT_EXPIRED,
    body:
      `The AI handled this conversation for ${minutes} minutes, the time limit set for this number, and didn't pass it to the team. The conversation went into distribution. If this keeps happening, check this number's AI agent and the time limit in Settings → Service.`,
    ref_kind: "conversation",
    ref_id: conversationId,
  });
  if (error) {
    logger.warn("[routing-worker] aviso de espera vencida não foi gravado", {
      organization_id: orgId,
      conversation_id: conversationId,
      error: error.message,
    });
    return false;
  }
  return true;
}


async function claimEvent(inQueueLocal: EventOfQueue): Promise<EventRow | null> {
  const admin = createAdminClient();
  const claimedAt = new Date().toISOString();
  const { data, error } = await admin
    .from("event_log")
    .update({ status: "processing", updated_at: claimedAt })
    .eq("id", inQueueLocal.id)
    .eq("organization_id", inQueueLocal.organization_id)
    .eq("status", "pending")
    .select("id, updated_at, payload, metadata")
    .maybeSingle();
  if (error) {
    logger.warn("[routing-worker] claim failed", { event_id: inQueueLocal.id, error: error.message });
    return null;
  }
  if (!data) return null;
  return {
    ...inQueueLocal,
    payload: (data.payload ?? {}) as Record<string, unknown>,
    metadata: (data.metadata ?? null) as Record<string, unknown> | null,
    claimed_at: data.updated_at,
  };
}

async function markDone(
  event: EventRow,
  outcome: RoutingOutcome,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const admin = createAdminClient();
  const consumed = Array.isArray(event.consumed_by) ? event.consumed_by.slice() : [];
  if (!consumed.includes(ROUTING_WORKER_KEY)) consumed.push(ROUTING_WORKER_KEY);
  const { error } = await admin
    .from("event_log")
    .update({
      status: "done",
      consumed_by: consumed,
      metadata: { ...(event.metadata ?? {}), outcome, handled_by: ROUTING_WORKER_KEY, ...extra },
      updated_at: new Date().toISOString(),
    })
    .eq("id", event.id)
    .eq("organization_id", event.organization_id)
    .eq("status", "processing")
    .eq("updated_at", event.claimed_at!);
  if (error)
    logger.warn("[routing-worker] markDone failed", { event_id: event.id, error: error.message });
}

async function requeueEvent(
  event: EventRow,
  now: Date,
  attempts: number,
  extra: Record<string, unknown>,
  nextAttemptAt?: string,
): Promise<void> {
  const admin = createAdminClient();
  const next = nextAttemptAt ?? new Date(now.getTime() + 60_000).toISOString();
  const { error } = await admin
    .from("event_log")
    .update({
      status: "pending",
      attempts,
      next_attempt_at: next,
      metadata: { ...(event.metadata ?? {}), last_requeue: { ...extra, at: now.toISOString() } },
      updated_at: new Date().toISOString(),
    })
    .eq("id", event.id)
    .eq("organization_id", event.organization_id)
    .eq("status", "processing")
    .eq("updated_at", event.claimed_at!);
  if (error)
    logger.warn("[routing-worker] requeue failed", { event_id: event.id, error: error.message });
}

async function notice(orgId: string, conversationId: string, reason: string): Promise<void> {
  const { error } = await createAdminClient().rpc("fn_routing_unassigned_notice", {
    p_org: orgId,
    p_conversation: conversationId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
}

function strOrNull(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

export async function ehMembroDaFila(
  admin: Pick<SupabaseClient, "from">,
  orgId: string,
  sectorId: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("attendant_sector_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("sector_id", sectorId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export async function carregarRegraDoNumero(
  admin: Pick<SupabaseClient, "from">,
  orgId: string,
  channelSessionId: string | null,
): Promise<RegraDoNumero | null> {
  if (!channelSessionId) return null;
  const { data, error } = await admin
    .from("channel_routing_policies")
    .select("distribution_mode, default_assignee_user_id, ai_wait_minutes")
    .eq("organization_id", orgId)
    .eq("channel_session_id", channelSessionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as {
    distribution_mode: string | null;
    default_assignee_user_id: string | null;
    ai_wait_minutes?: number | null;
  };
  return {
    distribution_mode: (row.distribution_mode ?? null) as RegraDoNumero["distribution_mode"],
    default_assignee_user_id: row.default_assignee_user_id ?? null,
    ai_wait_minutes: row.ai_wait_minutes ?? null,
  };
}

export async function motivoDoCasoParaRoteamento(
  admin: Pick<SupabaseClient, "from">,
  orgId: string,
  conversation: { id: string; last_inbound_at?: string | null },
): Promise<MotivoDoCaso | null> {
  const { data, error } = await admin
    .from("agent_cases")
    .select("status, closed_at, updated_at")
    .eq("organization_id", orgId)
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("[routing-worker] não consegui ler o caso da conversa — seguindo para a fila", {
      organization_id: orgId,
      conversation_id: conversation.id,
      error: error.message,
    });
    return null;
  }
  const caseLocal = data as {
    status: string;
    closed_at: string | null;
    updated_at: string | null;
  } | null;
  return motivoParaNaoRotear(
    caseLocal
      ? {
          status: caseLocal.status,
          encerradoEm: caseLocal.closed_at ?? null,
          atualizadoEm: caseLocal.updated_at ?? null,
        }
      : null,
    conversation.last_inbound_at ?? null,
  );
}

export async function adotarLeadsDoContato(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  contactId: string | null,
  userId: string,
): Promise<number> {
  if (!contactId) return 0;
  try {
    const { data, error } = await admin
      .from("crm_leads")
      .update({
        owner_user_id: userId,
        owner_kind: "user",
        updated_at: new Date().toISOString(),
      })
      .eq("organization_id", orgId)
      .eq("contact_id", contactId)
      .eq("status", "open")
      .is("owner_user_id", null)
      .is("owner_agent_id", null)
      .select("id");
    if (error) {
      logger.warn("[routing-worker] não consegui dar dono ao lead do contato", {
        organization_id: orgId,
        contact_id: contactId,
        error: error.message,
      });
      return 0;
    }
    return (data ?? []).length;
  } catch (err) {
    logger.warn("[routing-worker] adoção de lead lançou", {
      organization_id: orgId,
      contact_id: contactId,
      error: err instanceof Error ? err.message : String(err),
    });
    return 0;
  }
}
