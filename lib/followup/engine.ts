import type { VariaveisDoModelo } from "@/lib/channels/meta/variaveis-do-fluxo";
import type { JobClaim } from "@/lib/agent-engine/queue/claim";
import { assertAgendaEffectSupabase } from "@/lib/agenda/efeito";
import { AgendaPuladoError } from "@/lib/agenda/escolha-no-envio";
import { escolhaDoFluxo } from "@/lib/agenda/escolha-no-envio-leitura";
import { AgendaDeferredError } from "@/lib/agenda/protecao-followup";
import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
import { isFollowupCasRecusado, StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
/**
 * Follow-up flow engine — worker tick (Task 4.1). Orchestrates DB access
 * around the pure decisions in `node-handlers.ts`:
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { portaDaAplicacao } from "@/lib/db";
import { logger } from "@/lib/logger";

import { flowGraphSchema, type FlowGraph, type FlowNode, type ReplySaveTo } from "./graph-schema";
import { TETO_DE_PASSOS_DO_MOTOR } from "./custo-no-motor";
import { enviosJaFeitos, redacoesDoPasso, redacoesNaOrdemDaVez } from "./variacoes-do-passo";
import {
  ACTION_RECHECK_MS,
  BACKOFF_MS,
  ehConfirmacao,
  latestRepeatIndex,
  occupancyEventCount,
  pisoDoInboundDaEspera,
  rechecksOciososDaAcao,
  turnoDaAcaoDescartado,
  actionTurnCompleted,
  processNode,
  repeatTakenFromEvents,
  repeatTotalFromEvents,
  resolveWaitPhase,
  selectEdge,
  ultimoDesfechoDe,
  type EnrollmentEventRef,
  type EnrollmentOutcome,
  type EnrollmentRow,
  type EnrollmentStatus,
  type LeadFacts,
  type NodeResult,
} from "./node-handlers";
import { coletarEsperasAdaptativas, type EsperaAdaptativa, type TimingPlan } from "./timing-plan";
import {
  avisoDeRecuperacaoEsgotada,
  type AvisoRecuperacaoEsgotada,
} from "./no-show-recuperacao-esgotada";
import { interpolarDestino, persistirRespostaFollowupSupabase } from "./persistir-resposta";
import { funilUnicoDasEtapas, idsDeEtapaCitados } from "./etapas-citadas";
import { desvioAntesDoEnvio } from "./condicao-antes-do-envio";
import { etiquetasDoLead } from "./etiquetas-do-lead";
import { criarTarefaInterna as criarTarefaNoCrm } from "@/lib/tarefas/criar-tarefa";
import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { getAction } from "@/lib/automation/actions";


import "@/lib/automation/actions/add-tag";
import { renderizarTextoDeFollowup } from "@/lib/automation/texto-do-followup";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { quandoDoRetornoVivo, reavaliarDepoisDoRetorno } from "./retorno-segura-o-fluxo";
import { triggerConfigSchema } from "./api-schemas";



const MAX_STEPS = TETO_DE_PASSOS_DO_MOTOR;
const CLAIM_LEASE_SECONDS = 120;
const DEFAULT_CLAIM_LIMIT = 20;
const MAX_ERROR_LEN = 300;

export interface EnrollmentPatch {
  status?: EnrollmentStatus;
  current_node_id?: string;
  next_eval_at?: string | null;
  claimed_until?: string | null;
  attempts?: number;
  last_error?: string | null;
  steps_taken?: number;
  outcome?: EnrollmentOutcome | null;
  cancel_reason?: string | null;
  completed_at?: string | null;
  updated_at?: string;

  timing_plan?: TimingPlan;
}

export interface FollowupJobRequest {
  organization_id: string;
  contact_id: string;
  payload: {
    service_boundary?: ServiceBoundary | null;
    followup_enrollment_id: string;
    node_id: string;
    source_step_key?: string;
    purpose: "send_message" | "classify" | "plan_timing";

    prompt_hint?: string;

    fallback_template_id?: string;
    /** action (mode 'text') — corpo pronto; o turno envia sem chamar o modelo. */
    fixed_body?: string;

    fixed_variacoes?: string[];

    fixed_media_url?: string;
    /**
     * action (mode 'template') — id em `message_templates` (texto pronto) OU em
     * `meta_templates` (modelo aprovado do canal, o único que sai com a janela de 24 h …
     */
    template_id?: string;

    template_values?: VariaveisDoModelo;
    volta_index?: number;
    volta_total?: number;

    classes?: string[];
    hint?: string;

    waits?: EsperaAdaptativa[];
  };
}

/** DB surface the engine needs — see file header for why this isn't `SupabaseClient` directly. */
export interface AdminClient {
  assertServiceBoundary?(enrollment: EnrollmentRow): Promise<void>;
  assertAgenda?(enrollment:EnrollmentRow):Promise<void>;

  retornoQueSeguraOFluxo?(enrollment: EnrollmentRow): Promise<string | null>;
  claimDueEnrollments(limit: number, leaseSeconds: number): Promise<EnrollmentRow[]>;
  loadFlowGraph(orgId: string, versionId: string): Promise<FlowGraph | null>;

  loadLeadFacts(orgId: string, contactId: string, pipelineId?: string | null): Promise<{
    lead_stage: string | null;

    tags: string[];
    contact_name?: string | null;
    custom_fields?: Record<string, unknown>;
  }>;

  loadFunisDasEtapas?(orgId: string, stageIds: string[]): Promise<(string | null)[]>;

  loadFusoDaOrganizacao?(orgId: string): Promise<string | null>;
  loadEnrollmentEvents(enrollmentId: string): Promise<EnrollmentEventRef[]>;

  loadRenderContext?(orgId: string, contactId: string): Promise<Record<string, unknown> | null>;
  /** Latest inbound `messages.body` for the contact (optionally scoped to the enrollment conversation). */
  loadLastInboundBody(
    orgId: string,
    contactId: string,
    conversationId: string | null,

    notBeforeOf?: string | null,
  ): Promise<string | null>;
  /** Inserts the step's audit event; `inserted:false` means idempotency_key already existed (23505 replay). */
  insertEnrollmentEvent(event: {
    organization_id: string;
    enrollment_id: string;
    node_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<{ inserted: boolean }>;
  applyEnrollmentStep?(id:string,orgId:string,patch:EnrollmentPatch,event:{job_claim?:JobClaim;job_id?:string;node_id:string;event_type:string;payload:Record<string,unknown>;idempotency_key:string}):Promise<void>;
  updateEnrollment(id: string, orgId: string, patch: EnrollmentPatch): Promise<void>;
  loadFlowPointerName(orgId: string, pointerId: string): Promise<string | null>;
  insertDeadInboxItem(item: { organization_id: string; title: string; body: string; ref_id: string }): Promise<void>;

  criarTarefaInterna?(item: {
    organization_id: string;
    contact_id: string;
    enrollment_id: string;

    config: Extract<FlowNode, { type: "internal_task" }>["config"];
  }): Promise<void>;

  moverLeadNoFunil?(item: {
    organization_id: string;
    contact_id: string;
    enrollment_id: string;
    config: Extract<FlowNode, { type: "move_lead" }>["config"];
  }): Promise<void>;
  /**
   * Nó `edit_lead_tag` (#2065): merge idempotente de tags no lead — a MESMA
   * `add_tag` do motor de automação. Opcional pelas mesmas razões acima.
   */
  editarTagDoLead?(item: {
    organization_id: string;
    contact_id: string;
    enrollment_id: string;
    config: Extract<FlowNode, { type: "edit_lead_tag" }>["config"];
  }): Promise<void>;

  abrirAvisoRecuperacaoEsgotada?(item: AvisoRecuperacaoEsgotada): Promise<void>;
  persistirRespostaFollowup(input: {
    organization_id: string;
    contact_id: string;
    save_to: ReplySaveTo;
    value: string;
  }): Promise<void>;
}

export interface TickDeps {
  db: AdminClient;
  clock: () => Date;
  enqueueJob: (job: FollowupJobRequest) => Promise<void>;
}

export interface TickSummary {

  claim_falhou?: boolean;
  claimed: number;
  advanced: number;
  scheduled: number;
  failed: number;
  dead: number;
}


export class VagaDoContatoOcupadaError extends Error {
  constructor() {
    super("vaga_do_contato_ocupada");
    this.name = "VagaDoContatoOcupadaError";
  }
}


export function erroDoPatch(error: { code?: string; message: string }): Error {
  if (error.code === "23505" && error.message.includes("idx_followup_enrollments_one_live")) {
    return new VagaDoContatoOcupadaError();
  }
  return new Error(error.message);
}


export const INTERVALO_DA_VAGA_OCUPADA_MS = 60 * 60 * 1000;


export const LIMITE_DA_VAGA_OCUPADA_MS = 7 * 24 * 60 * 60 * 1000;


export const MOTIVO_DA_VAGA_OCUPADA_DEMAIS = "Another follow-up held the contact for 7 days";

function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  // last_error nunca carrega PII — mensagens são strings de código controladas
  // pelo próprio engine;
  return raw.slice(0, MAX_ERROR_LEN);
}

function eventTypeFor(result: NodeResult): string {
  switch (result.kind) {
    case "advance":


      return result.reason === "plan_timeout" ? "timing_plan_desistido" : "node_advanced";
    case "wait":
      return "wait_started";
    case "enqueue_turn":
      return result.purpose === "classify" ? "classify_enqueued" : "turn_enqueued";
    case "recheck":
      return "action_recheck";
    case "complete":
      return "flow_completed";
    // `dead`/`fail` never reach the event-insert (handled at the top of applyResult) — cases
    // present only for switch exhaustiveness, mirroring how `fail` is already listed here.
    case "dead":
      return "flow_dead";
    case "fail":
      return "node_failed";
  }
}

function eventPayload(result: NodeResult): Record<string, unknown> {
  switch (result.kind) {
    case "advance":
      return {
        next_node_id: result.next_node_id,
        ...(result.reason !== undefined ? { reason: result.reason } : {}),
        ...(result.repeat !== undefined
          ? { repeat_index: result.repeat.index, repeat_total: result.repeat.total }
          : {}),
        ...(result.class !== undefined ? { class: result.class } : {}),
      };
    case "wait":
      return {
        next_eval_at: result.next_eval_at.toISOString(),
        ...(result.wake_status !== undefined ? { wake_status: result.wake_status } : {}),
      };
    case "recheck":
      return { next_eval_at: result.next_eval_at.toISOString() };
    case "enqueue_turn":
      return { purpose: result.purpose, wake_status: result.wake_status };
    case "complete":
      return { outcome: result.outcome, cancel_reason: result.cancel_reason ?? null };
    case "dead":
      return { reason: result.reason };
    case "fail":
      return { error: result.error };
  }
}

/**
 * O texto do passo com `{{volta}}`/`{{voltas}}` — e, quando o chamador manda o
 * contexto do contato e do negócio (#2528), com `{{nome}}`, `{{primeiro_nome}}` …
 */
function interpolateReturn(
  texto: string,
  events: EnrollmentEventRef[],
  contextLocal?: Record<string, unknown> | null,
): string {
  const volta = latestRepeatIndex(events);
  const withReturn = volta
    ? texto.replaceAll("{{volta}}", String(volta.index)).replaceAll("{{voltas}}", String(volta.total))
    : texto;
  return contextLocal ? renderizarTextoDeFollowup(withReturn, contextLocal) : withReturn;
}


function turnPayloadExtras(
  node: FlowNode,
  smartWaits: EsperaAdaptativa[],
  events: EnrollmentEventRef[] = [],
  contextLocal2?: Record<string, unknown> | null,

  seed?: string,
): Partial<FollowupJobRequest["payload"]> {
  if (node.type === "action" && node.config.mode === "ai_message") {
    return {
      prompt_hint: interpolateReturn(node.config.prompt_hint, events),
      ...(node.config.fallback_template_id ? { fallback_template_id: node.config.fallback_template_id } : {}),
    };
  }
  if (node.type === "action" && node.config.mode === "text") {


    const wordings = redacoesDoPasso(node.config);

    const orderLocal = redacoesNaOrdemDaVez(wordings, seed ?? "", enviosJaFeitos(events));
    return {
      fixed_body: interpolateReturn(orderLocal[0]!, events, contextLocal2),
      ...(orderLocal.length > 1
        ? { fixed_variacoes: orderLocal.map((wording) => interpolateReturn(wording, events, contextLocal2)) }
        : {}),
      ...(node.config.media_url ? { fixed_media_url: node.config.media_url } : {}),
    };
  }
  if (node.type === "action" && node.config.mode === "template") {
    const volta = latestRepeatIndex(events);
    return {
      template_id: node.config.template_id,
      ...(node.config.template_values ? { template_values: node.config.template_values } : {}),
      ...(volta ? { volta_index: volta.index, volta_total: volta.total } : {}),
    };
  }
  if (node.type === "ai_classify") {
    return { classes: node.config.classes, ...(node.config.hint !== undefined ? { hint: node.config.hint } : {}) };
  }
  if (node.type === "trigger") {


    return { waits: smartWaits };
  }
  return {};
}

async function markDead(
  db: AdminClient,
  clock: () => Date,
  enrollment: EnrollmentRow,
  reason: string,
  attempts?: number,
): Promise<void> {
  const sanitized = errorMessage(reason);



  const flowName = (await db.loadFlowPointerName(enrollment.organization_id, enrollment.pointer_id)) ?? enrollment.pointer_id;
  await db.insertDeadInboxItem({
    organization_id: enrollment.organization_id,
    title: "A follow-up flow stopped retrying",
    body: `The flow "${flowName}" (enrollment ${enrollment.id}) was marked as "dead": ${sanitized}`,
    ref_id: enrollment.id,
  });

  await db.updateEnrollment(enrollment.id, enrollment.organization_id, {
    ...(attempts !== undefined ? { attempts } : {}),
    status: "dead",
    cancel_reason: sanitized,
    last_error: sanitized,
    next_eval_at: null,
    claimed_until: null,
    completed_at: clock().toISOString(),
    updated_at: clock().toISOString(),
  });
}

async function applyHandlerFailure(
  deps: Pick<TickDeps, "db" | "clock">,
  enrollment: EnrollmentRow,
  rawError: string,
  summary: TickSummary,
): Promise<void> {
  const { db, clock } = deps;
  summary.failed++;

  const attempts = enrollment.attempts + 1;
  if (attempts > enrollment.max_attempts) {
    await markDead(db, clock, enrollment, rawError, attempts);
    summary.dead++;
    return;
  }

  const backoffMs = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]!;
  await db.updateEnrollment(enrollment.id, enrollment.organization_id, {
    attempts,
    last_error: errorMessage(rawError),
    next_eval_at: new Date(clock().getTime() + backoffMs).toISOString(),
    claimed_until: null,
    updated_at: clock().toISOString(),
  });
}


function deferralIso(evento: EnrollmentEventRef | undefined, agora: Date): string {
  const since = evento?.payload?.desde;
  if (typeof since === "string" && !Number.isNaN(Date.parse(since))) return since;
  return agora.toISOString();
}


async function deferBySlotOccupied(
  deps: Pick<TickDeps, "db" | "clock">,
  enrollment: EnrollmentRow,
): Promise<void> {
  const { db, clock } = deps;
  const agora = clock();
  const chave = `${enrollment.current_node_id}:${enrollment.steps_taken}:vaga_ocupada`;
  const reevaluateIn = new Date(agora.getTime() + INTERVALO_DA_VAGA_OCUPADA_MS);



  const eventsLocal = await db.loadEnrollmentEvents(enrollment.id);
  const previous = eventsLocal.find(
    (e) => e.node_id === enrollment.current_node_id && e.idempotency_key === chave,
  );
  const sinceISO = deferralIso(previous, agora);
  const waitedMs = agora.getTime() - Date.parse(sinceISO);

  if (waitedMs >= LIMITE_DA_VAGA_OCUPADA_MS) {

    const nome =
      (await db.loadFlowPointerName(enrollment.organization_id, enrollment.pointer_id)) ??
      enrollment.pointer_id;
    await db.insertDeadInboxItem({
      organization_id: enrollment.organization_id,
      title: "A scheduled follow-up couldn't be sent",
      body:
        `The flow "${nome}" waited 7 days for this contact's other follow-up to finish, and the sending was canceled (enrollment ${enrollment.id}). Reach the contact another way if it still makes sense.`,
      ref_id: enrollment.id,
    });
    await db.insertEnrollmentEvent({
      organization_id: enrollment.organization_id,
      enrollment_id: enrollment.id,
      node_id: enrollment.current_node_id,
      event_type: "gave_up_taken_slot",
      payload: { desde: sinceISO, reavaliar_em: reevaluateIn.toISOString() },
      idempotency_key: `${chave}:desistiu`,
    });
    await db.updateEnrollment(enrollment.id, enrollment.organization_id, {
      status: "cancelled",
      cancel_reason: MOTIVO_DA_VAGA_OCUPADA_DEMAIS,
      next_eval_at: null,
      claimed_until: null,
      completed_at: agora.toISOString(),
      updated_at: agora.toISOString(),
    });
    return;
  }



  await db.insertEnrollmentEvent({
    organization_id: enrollment.organization_id,
    enrollment_id: enrollment.id,
    node_id: enrollment.current_node_id,
    event_type: "waiting_for_taken_slot",
    payload: { desde: sinceISO, reavaliar_em: reevaluateIn.toISOString() },
    idempotency_key: chave,
  });
  await db.updateEnrollment(enrollment.id, enrollment.organization_id, {
    next_eval_at: reevaluateIn.toISOString(),
    claimed_until: null,
    updated_at: agora.toISOString(),
  });
}

function tallyOutcome(result: NodeResult, summary: TickSummary): void {
  if (result.kind === "advance" || result.kind === "complete") {
    summary.advanced++;
  } else if (result.kind === "wait" || result.kind === "enqueue_turn" || result.kind === "recheck") {
    summary.scheduled++;
  }
}

async function applyResult(
  deps: TickDeps,
  enrollment: EnrollmentRow,
  node: FlowNode,
  result: NodeResult,
  summary: TickSummary,
  smartWaits: EsperaAdaptativa[] = [],
  events: EnrollmentEventRef[] = [],
  replyForRecord: string | null = null,
  contextLocal3?: Record<string, unknown> | null,
): Promise<void> {
  const { db, clock, enqueueJob } = deps;
  await db.assertServiceBoundary?.(enrollment);

  if (result.kind === "fail") {
    await applyHandlerFailure(deps, enrollment, result.error, summary);
    return;
  }

  if (result.kind === "dead") {
    // Action dead-man: turn never completed after MAX_ACTION_RECHECKS. Reuse the shared
    // markDead path (status='dead' + agent_inbox_items kind 'followup_dead') — same as …
    await markDead(db, clock, enrollment, result.reason);
    summary.dead++;
    return;
  }

  const idemKey = `${node.id}:${enrollment.steps_taken}`;
  const wantedType = eventTypeFor(result);
  const { inserted } = await db.insertEnrollmentEvent({
    organization_id: enrollment.organization_id,
    enrollment_id: enrollment.id,
    node_id: node.id,
    event_type: wantedType,
    payload: eventPayload(result),
    idempotency_key: idemKey,
  });
  const isReplay = !inserted;

  // Nó `internal_task` (#1540): a tarefa nasce AQUI, depois do evento do passo
  // ter sido gravado — o idempotency_key é a trava.
  if (result.kind === "advance" && !isReplay && node.type === "internal_task") {
    try {
      await db.criarTarefaInterna?.({
        organization_id: enrollment.organization_id,
        contact_id: enrollment.contact_id,
        enrollment_id: enrollment.id,
        config: node.config,
      });
    } catch (err) {


      logger.warn("followup_internal_task_failed", {
        organization_id: enrollment.organization_id,
        enrollment_id: enrollment.id,
        node_id: node.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Mesma forma e MESMO motivo do `internal_task` acima: a escrita nasce DEPOIS
  // do evento do passo, porque o `idempotency_key` (`${nó}:${passo}`) é a trava …
  if (result.kind === "advance" && !isReplay && node.type === "move_lead") {
    try {
      await db.moverLeadNoFunil?.({
        organization_id: enrollment.organization_id,
        contact_id: enrollment.contact_id,
        enrollment_id: enrollment.id,
        config: node.config,
      });
    } catch (err) {
      logger.warn("followup_move_lead_failed", {
        organization_id: enrollment.organization_id,
        enrollment_id: enrollment.id,
        node_id: node.id,
        error: err instanceof Error ? err.message : String(err),
      });


      try {
        await db.insertEnrollmentEvent({
          organization_id: enrollment.organization_id,
          enrollment_id: enrollment.id,
          node_id: node.id,
          event_type: "move_lead_failed",
          payload: {
            error: err instanceof Error ? err.message : String(err),
            codigo: err instanceof ApiError ? err.code : null,
          },
          idempotency_key: `${idemKey}:falha`,
        });
      } catch (recordErr) {
        logger.warn("followup_move_lead_failed_event_failed", {
          organization_id: enrollment.organization_id,
          enrollment_id: enrollment.id,
          node_id: node.id,
          error: recordErr instanceof Error ? recordErr.message : String(recordErr),
        });
      }
    }
  }
  if (result.kind === "advance" && !isReplay && node.type === "edit_lead_tag") {
    try {
      await db.editarTagDoLead?.({
        organization_id: enrollment.organization_id,
        contact_id: enrollment.contact_id,
        enrollment_id: enrollment.id,
        config: node.config,
      });
    } catch (err) {
      logger.warn("followup_edit_lead_tag_failed", {
        organization_id: enrollment.organization_id,
        enrollment_id: enrollment.id,
        node_id: node.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Corrida clássica: completeTurn grava `action_sent` com a chave N:steps e
  // avança;
  if (isReplay) {
    const fresh = await db.loadEnrollmentEvents(enrollment.id);
    const prior = fresh.find((e) => e.idempotency_key === idemKey);
    if (prior?.event_type && prior.event_type !== wantedType) {
      // Evento do passo gravado; o update da inscrição pode ter se perdido.
      // `wait_started` é o irmão do `action_sent`:
      if (
        result.kind === "advance" &&
        (prior.event_type === "action_sent" || prior.event_type === "wait_started")
      ) {
        await db.updateEnrollment(enrollment.id, enrollment.organization_id, {
          current_node_id: result.next_node_id,
          status: "active",
          next_eval_at: result.next_eval_at.toISOString(),
          steps_taken: enrollment.steps_taken + 1,
          claimed_until: null,
          updated_at: clock().toISOString(),
        });
        tallyOutcome(result, summary);
      }
      return;
    }
  }

  const patch: EnrollmentPatch = {
    steps_taken: enrollment.steps_taken + 1,
    claimed_until: null,
    updated_at: clock().toISOString(),
  };

  switch (result.kind) {
    case "advance":
      patch.current_node_id = result.next_node_id;
      patch.status = "active";
      patch.next_eval_at = result.next_eval_at.toISOString();
      break;
    case "wait":
      patch.current_node_id = enrollment.current_node_id;
      patch.status = result.wake_status ?? "active";
      patch.next_eval_at = result.next_eval_at.toISOString();
      break;
    case "recheck":
      // recheck = action turn in flight: stay on the node, stay active, look again after the
      // recheck delay. No enqueueJob (the whole point) — the in-flight turn owns the send.
      patch.current_node_id = enrollment.current_node_id;
      patch.status = "active";
      patch.next_eval_at = result.next_eval_at.toISOString();
      break;
    case "enqueue_turn": {
      patch.current_node_id = enrollment.current_node_id;
      patch.status = result.wake_status;


      const graceMs =
        node.type === "ai_classify" || node.type === "match_reply"
          ? node.config.grace_timeout_ms
          : ACTION_RECHECK_MS;
      patch.next_eval_at = new Date(clock().getTime() + graceMs).toISOString();
      if (!isReplay) {
        await db.assertServiceBoundary?.(enrollment);
        await enqueueJob({
          organization_id: enrollment.organization_id,
          contact_id: enrollment.contact_id,
          payload: {
            service_boundary: enrollment.service_boundary ?? null,
            followup_enrollment_id: enrollment.id,
            node_id: node.id,
            source_step_key: idemKey,
            purpose: result.purpose,
            ...turnPayloadExtras(node, smartWaits, events, contextLocal3, enrollment.contact_id),
            ...(result.fixed_body ? { fixed_body: result.fixed_body } : {}),
          },
        });
      }
      break;
    }
    case "complete":
      patch.current_node_id = enrollment.current_node_id;
      patch.status = "completed";
      patch.next_eval_at = null;
      patch.completed_at = clock().toISOString();
      patch.outcome = result.outcome;
      if (result.cancel_reason) patch.cancel_reason = result.cancel_reason;
      break;
  }



  const noticeExhausted = avisoDeRecuperacaoEsgotada(enrollment, result, isReplay);
  if (noticeExhausted) {
    await db.abrirAvisoRecuperacaoEsgotada?.(noticeExhausted);
  }

  await db.updateEnrollment(enrollment.id, enrollment.organization_id, patch);

  if (
    result.kind === "advance" &&
    !isReplay &&
    replyForRecord &&
    node.type === "match_reply" &&
    node.config.save_to &&
    (node.config.if_exists ?? "overwrite") !== "skip" &&
    !((node.config.if_exists ?? "overwrite") === "confirm" && ehConfirmacao(replyForRecord))
  ) {
    try {
      await db.assertServiceBoundary?.(enrollment);
      await db.persistirRespostaFollowup({
        organization_id: enrollment.organization_id,
        contact_id: enrollment.contact_id,
        save_to: interpolarDestino(node.config.save_to, events),
        value: replyForRecord,
      });
    } catch (err) {
      logger.warn("followup: gravar resposta falhou; o fluxo já avançou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!isReplay) tallyOutcome(result, summary);
}

/**
 * Resposta do WhatsApp neste request — não espera claim/cron.
 * `inboundBody` é o texto desta mensagem (substitui nome já gravado na captação).
 */
export async function aplicarRespostaInbound(
  deps: TickDeps,
  enrollment: EnrollmentRow,
  inboundBody: string,
): Promise<void> {
  const summary: TickSummary = { claimed: 0, advanced: 0, scheduled: 0, failed: 0, dead: 0 };
  await processEnrollment(deps, enrollment, summary, inboundBody);
}

/** Um passo do grafo sem claim global — captação arranca o fluxo novo sem
 *  tratar `waiting_reply` de outro lead como timeout. */
export async function avancarEnrollmentAtivo(
  deps: TickDeps,
  enrollment: EnrollmentRow,
): Promise<void> {
  const summary: TickSummary = { claimed: 0, advanced: 0, scheduled: 0, failed: 0, dead: 0 };
  await processEnrollment(deps, enrollment, summary);
}


const REASON_FROM_BOUNDARY_EXPIRED = {
  curto: "Conversation closed or replaced",
  explica: "the conversation that started it was closed or replaced",
} as const;

const REASON_FROM_CALENDAR_EXPIRED = {
  curto: "Follow-up schedule expired",
  explica: "the follow-up schedule is no longer valid",
} as const;

async function processEnrollment(
  deps: TickDeps,
  enrollment: EnrollmentRow,
  summary: TickSummary,
  inboundBodyOverride?: string,
): Promise<void> {
  const { db, clock } = deps;

  let guard: "fronteira" | "agenda" = "fronteira";
  try {
    await db.assertServiceBoundary?.(enrollment);
    if (enrollment.status !== "dormente") {
      guard = "agenda";
      try {
        await db.assertAgenda?.(enrollment);
      } catch (calendarErr) {

        if (!(calendarErr instanceof AgendaPuladoError)) throw calendarErr;
      }
    }
  } catch (error) {
    if(error instanceof AgendaDeferredError){
      if(error.protection.motivo === "leitura_indisponivel") throw error;
      await db.updateEnrollment(enrollment.id,enrollment.organization_id,{next_eval_at:error.protection.reavaliar_em,claimed_until:null,last_error:error.message});
      return;
    }
    if (!(error instanceof StaleServiceBoundaryError)) throw error;

    const cause = guard === "agenda" ? REASON_FROM_CALENDAR_EXPIRED : REASON_FROM_BOUNDARY_EXPIRED;
    if (enrollment.status === "dormente") {
      const nome =
        (await db.loadFlowPointerName(enrollment.organization_id, enrollment.pointer_id)) ??
        enrollment.pointer_id;
      await db.insertDeadInboxItem({
        organization_id: enrollment.organization_id,
        title: "A scheduled follow-up couldn't be sent",
        body:
          `The flow "${nome}" was waiting for the follow-up date, but ${cause.explica} in the middle of the wait, and the sending was canceled (enrollment ${enrollment.id}). Reach the contact another way if it still makes sense.`,
        ref_id: enrollment.id,
      });
    }
    await db.updateEnrollment(enrollment.id, enrollment.organization_id, { status: "cancelled", cancel_reason: cause.curto, claimed_until: null, completed_at: clock().toISOString() });
    return;
  }



  if (inboundBodyOverride === undefined) {
    const holdsUntil = await db.retornoQueSeguraOFluxo?.(enrollment);
    if (holdsUntil) {
      await db.insertEnrollmentEvent({
        organization_id: enrollment.organization_id,
        enrollment_id: enrollment.id,
        node_id: enrollment.current_node_id,
        event_type: "held_by_return",
        payload: { next_eval_at: holdsUntil },
        idempotency_key: `${enrollment.current_node_id}:${enrollment.steps_taken}:retorno:${holdsUntil}`,
      });
      await db.updateEnrollment(enrollment.id, enrollment.organization_id, { next_eval_at: holdsUntil, claimed_until: null });
      return;
    }
  }


  if (enrollment.steps_taken > MAX_STEPS) {
    await markDead(db, clock, enrollment, "max_steps");
    summary.dead++;
    return;
  }

  const graph = await db.loadFlowGraph(enrollment.organization_id, enrollment.version_id);
  if (!graph) throw new Error("flow_version_not_found");

  const node = graph.nodes.find((n) => n.id === enrollment.current_node_id);
  if (!node) throw new Error("node_not_found");
  if (inboundBodyOverride !== undefined && node.type !== "match_reply" && node.type !== "wait") {
    return;
  }



  const stagesOfGraph = idsDeEtapaCitados(graph.nodes);
  const pipelineOfFlow =
    stagesOfGraph.length > 0 && db.loadFunisDasEtapas
      ? funilUnicoDasEtapas(await db.loadFunisDasEtapas(enrollment.organization_id, stagesOfGraph))
      : null;
  const leadRow = await db.loadLeadFacts(
    enrollment.organization_id,
    enrollment.contact_id,
    pipelineOfFlow,
  );


  const hasRuleOfData = graph.nodes.some(
    (n) => n.type === "condition" && n.config.checks.some((c) => c.field === "lead_date"),
  );


  const hasWaitWithTime = graph.nodes.some(
    (n) => n.type === "wait" && n.config.mode === "fixed" && n.config.ate_o_horario !== undefined,
  );
  const timeZoneFromOrg =
    (hasRuleOfData || hasWaitWithTime) && db.loadFusoDaOrganizacao
      ? await db.loadFusoDaOrganizacao(enrollment.organization_id)
      : null;

  const lead: LeadFacts = {
    fuso: timeZoneFromOrg,
    lead_stage: leadRow.lead_stage,
    tags: leadRow.tags,
    steps_taken: enrollment.steps_taken,


    last_outcome: null,
    contact_name: leadRow.contact_name ?? null,
    custom_fields: leadRow.custom_fields,
  };

  let waitElapsed: boolean | undefined;
  let wokeEarly: boolean | undefined;
  let actionEnqueued: boolean | undefined;
  let actionRecheckCount: number | undefined;
  let actionCompleted: boolean | undefined;
  let planEnqueued: boolean | undefined;
  let planRecheckCount: number | undefined;
  let repeatTaken: number | undefined;
  let repeatTotal: number | null | undefined;
  let matchReplyOccupied = false;
  let events: EnrollmentEventRef[] = [];

  const smartWaits = node.type === "trigger" ? coletarEsperasAdaptativas(graph.nodes) : [];
  const willPlan = smartWaits.length > 0 && (enrollment.timing_plan ?? null) === null;
  const needsEvents =
    willPlan ||
    node.type === "wait" ||
    node.type === "ai_classify" ||
    node.type === "match_reply" ||
    node.type === "action" ||
    node.type === "repeat" ||
    // O `condition` só entra aqui por causa de `last_outcome`: o desfecho do
    // passo anterior mora nos eventos (evento `ai_classified`), e sem lê-los o …
    node.type === "condition";

  if (needsEvents) {
    events = await db.loadEnrollmentEvents(enrollment.id);
  }

  if (node.type === "condition") {
    lead.last_outcome = ultimoDesfechoDe(events);
  }

  if (willPlan) {
    planEnqueued = resolveWaitPhase(events, node.id, enrollment.steps_taken);
    planRecheckCount = events.filter((e) => e.node_id === node.id).length;
  }

  if (node.type === "wait" || node.type === "ai_classify" || node.type === "match_reply" || node.type === "action") {
    waitElapsed = resolveWaitPhase(events, node.id, enrollment.steps_taken);

    if (node.type === "match_reply") {
      matchReplyOccupied = occupancyEventCount(events, node.id) > 0;
    }
    if (node.type === "ai_classify" || node.type === "match_reply" || node.type === "wait") {
      const wakeKey = `${node.id}:${enrollment.steps_taken}:wake`;
      wokeEarly = events.some((e) => e.node_id === node.id && e.idempotency_key === wakeKey);
    }
    if (node.type === "action") {

      actionEnqueued = waitElapsed && !turnoDaAcaoDescartado(events, node.id);


      actionRecheckCount = rechecksOciososDaAcao(events, node.id);
      actionCompleted = actionTurnCompleted(events, node.id);
    }
  }
  const textInbound = inboundBodyOverride?.trim() ?? "";
  if (textInbound && (node.type === "match_reply" || node.type === "wait")) {
    wokeEarly = true;
  }

  if (node.type === "repeat") {
    repeatTaken = repeatTakenFromEvents(events, node.id);
    repeatTotal = repeatTotalFromEvents(events, node.id);
  }

  let lastInboundBody: string | undefined;
  if (textInbound && node.type === "match_reply") {
    lastInboundBody = textInbound;
  } else if (
    (node.type === "match_reply" && (wokeEarly || waitElapsed || matchReplyOccupied)) ||
    (node.type === "repeat" && repeatTotal == null)
  ) {
    // Sempre no contato inteiro: a captação e o WhatsApp podem ser conversas
    // diferentes, e filtrar pela conversation_id do enrollment esconde o SIM.
    lastInboundBody =
      (await db.loadLastInboundBody(
        enrollment.organization_id,
        enrollment.contact_id,
        null,
        node.type === "match_reply"
          ? pisoDoInboundDaEspera(node, events, enrollment.updated_at)
          : enrollment.updated_at,
      )) ?? "";
    if (node.type === "match_reply" && lastInboundBody.trim()) {
      wokeEarly = true;
    }
  }

  const nextAlways = selectEdge(graph.edges, node.id, { type: "always" });
  const next = nextAlways ? (graph.nodes.find((n) => n.id === nextAlways.target) ?? null) : null;

  let result = processNode({
    node,
    edges: graph.edges,
    enrollment,
    lead,
    clock,
    waitElapsed,
    wokeEarly,
    lastInboundBody,
    actionEnqueued,
    actionRecheckCount,
    actionCompleted,
    smartWaits,
    planEnqueued,
    planRecheckCount,
    repeatTaken,
    repeatTotal,
    proximo: next,
  });


  if (result.kind === "enqueue_turn" && result.purpose === "send_message" && node.type === "action") {
    const detour = desvioAntesDoEnvio(graph.nodes, graph.edges, node.id, lead, clock());
    if (detour) {
      await db.insertEnrollmentEvent({
        organization_id: enrollment.organization_id,
        enrollment_id: enrollment.id,
        node_id: node.id,
        event_type: "condition_revalidated",
        payload: { esperado: detour.esperado, agora: detour.agora, proximo: detour.proximo },
        idempotency_key: `${node.id}:${enrollment.steps_taken}:revalidado`,
      });
      logger.info("followup: condição deixou de valer no instante do envio — não enviou", {
        organization_id: enrollment.organization_id,
        enrollment_id: enrollment.id,
        node_id: node.id,
        esperado: detour.esperado,
        agora: detour.agora,
      });
      result = { kind: "advance", next_node_id: detour.proximo, next_eval_at: clock() };
    }
  }



  const contextLocal4 =
    result.kind === "enqueue_turn" && node.type === "action" && node.config.mode === "text"
      ? await db.loadRenderContext?.(enrollment.organization_id, enrollment.contact_id)
      : null;

  await applyResult(
    deps,
    enrollment,
    node,
    result,
    summary,
    smartWaits,
    events,
    node.type === "match_reply" && wokeEarly ? (lastInboundBody ?? "").trim() || null : null,
    contextLocal4,
  );
}

export async function runFollowupTick(deps: TickDeps, opts?: { limit?: number }): Promise<TickSummary> {
  const summary: TickSummary = { claimed: 0, advanced: 0, scheduled: 0, failed: 0, dead: 0 };

  let claimed: EnrollmentRow[];
  try {
    claimed = await deps.db.claimDueEnrollments(opts?.limit ?? DEFAULT_CLAIM_LIMIT, CLAIM_LEASE_SECONDS);
  } catch (err) {


    logger.error("followup: claim falhou — tick sem enrollments, NAO e 'nada vencido'", {
      erro: err instanceof Error ? err.message : String(err),
    });
    summary.claim_falhou = true;
    return summary;
  }
  summary.claimed = claimed.length;

  for (const enrollment of claimed) {
    try {
      await processEnrollment(deps, enrollment, summary);
    } catch (err) {
      try {


        if (err instanceof VagaDoContatoOcupadaError && enrollment.status === "dormente") {
          await deferBySlotOccupied(deps, enrollment);
          continue;
        }

        await applyHandlerFailure(deps, enrollment, errorMessage(err), summary);
      } catch {
        // Até a escrita de falha falhou (DB fora do ar no meio do tick) — o
        // enrollment fica com o claim até o lease expirar e um tick futuro
        // tenta de novo; nunca deixa isso derrubar os OUTROS enrollments do lote.
      }
    }
  }

  return summary;
}

/** Production adapter: `AdminClient` backed by the real Supabase service-role client. */
export function createSupabaseAdminClient(admin: SupabaseClient): AdminClient {
  const revisions=new Map<string,number>();
  return {
    async assertServiceBoundary(enrollment) { if(!revisions.has(enrollment.id) && enrollment.revision!==undefined) revisions.set(enrollment.id,enrollment.revision); await assertServiceBoundarySupabase(admin, enrollment.service_boundary ?? null); },
    async retornoQueSeguraOFluxo(enrollment) {
      const quando = await quandoDoRetornoVivo(admin, enrollment.organization_id, enrollment.contact_id);
      if (quando === null) return null;
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("trigger_config")
        .eq("organization_id", enrollment.organization_id)
        .eq("id", enrollment.pointer_id)
        .maybeSingle();
      if (error) throw new Error(`pointer_query_failed: ${error.message}`);
      const trigger = triggerConfigSchema.safeParse((data as { trigger_config?: unknown } | null)?.trigger_config);
      if (!trigger.success || trigger.data.kind !== "silence") return null;
      return reavaliarDepoisDoRetorno(quando, trigger.data.params.threshold_minutes);
    },
    async assertAgenda(enrollment){


      const selection = await escolhaDoFluxo(admin, enrollment.organization_id, enrollment.id);
      await assertAgendaEffectSupabase(admin,{organizationId:enrollment.organization_id,contactId:enrollment.contact_id,enrollmentId:enrollment.id,nodeId:enrollment.current_node_id,escolhaNoEnvio:selection});
    },
    async claimDueEnrollments(limit, leaseSeconds) {
      const { data, error } = await admin.rpc("fn_claim_due_followup_enrollments", {
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
      });
      if (error) throw new Error(error.message);
      for(const row of data??[]) revisions.set(row.id,Number(row.revision));
      return (data ?? []) as EnrollmentRow[];
    },
    async loadFlowGraph(orgId, versionId) {
      const { data, error } = await admin
        .from("followup_flow_versions")
        .select("graph")
        .eq("organization_id", orgId)
        .eq("id", versionId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return flowGraphSchema.parse(data.graph);
    },
    async loadFusoDaOrganizacao(orgId) {
      const { data, error } = await admin
        .from("organizations")
        .select("timezone")
        .eq("id", orgId)
        .maybeSingle();


      if (error) {
        logger.warn("followup: fuso da organização não lido; a regra de data usa o padrão", {
          organization_id: orgId,
          error: error.message,
        });
        return null;
      }
      return (data as { timezone?: string | null } | null)?.timezone ?? null;
    },
    async loadFunisDasEtapas(orgId, stageIds) {
      if (stageIds.length === 0) return [];
      const { data, error } = await admin
        .from("crm_stages")
        .select("pipeline_id")
        .eq("organization_id", orgId)
        .in("id", stageIds);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r: { pipeline_id: string | null }) => r.pipeline_id);
    },
    async loadLeadFacts(orgId, contactId, pipelineId) {


      const ofContact = admin
        .from("crm_leads")
        .select("stage_id, tags, custom_fields")
        .eq("organization_id", orgId)
        .eq("contact_id", contactId);
      const [{ data: lead, error: leadErr }, { data: contact, error: contactErr }] = await Promise.all([
        (pipelineId ? ofContact.eq("pipeline_id", pipelineId) : ofContact)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin.from("contacts").select("name, tags").eq("organization_id", orgId).eq("id", contactId).maybeSingle(),
      ]);
      if (leadErr) throw new Error(leadErr.message);
      if (contactErr) throw new Error(contactErr.message);
      const custom =
        lead?.custom_fields && typeof lead.custom_fields === "object" && !Array.isArray(lead.custom_fields)
          ? (lead.custom_fields as Record<string, unknown>)
          : {};
      return {
        lead_stage: lead?.stage_id ?? null,


        tags: etiquetasDoLead(lead?.tags, contact?.tags),
        contact_name: contact?.name ?? null,
        custom_fields: custom,
      };
    },

    async loadRenderContext(orgId, contactId) {
      const [{ data: lead, error: leadErr }, { data: contact, error: contactErr }] = await Promise.all([
        admin
          .from("crm_leads")
          .select("*")
          .eq("organization_id", orgId)
          .eq("contact_id", contactId)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin.from("contacts").select("*").eq("organization_id", orgId).eq("id", contactId).maybeSingle(),
      ]);
      if (leadErr) throw new Error(leadErr.message);
      if (contactErr) throw new Error(contactErr.message);
      const contextLocal5: Record<string, unknown> = {};
      if (contact) contextLocal5.contact = contact;
      if (lead) contextLocal5.lead = lead;
      return contextLocal5;
    },
    async loadLastInboundBody(orgId, contactId, conversationId, notBeforeOfLocal) {
      const ids = await idsDoContatoEGemeos(admin, orgId, contactId);
      let q = admin
        .from("messages")
        .select("body")
        .eq("organization_id", orgId)
        .in("contact_id", ids)
        .eq("direction", "inbound")
        // #2815: a reação (👍) é inbound sem `body` — se contasse, esconderia o "SIM" que ela segue.
        .neq("type", "reaction");
      if (conversationId) q = q.eq("conversation_id", conversationId);
      if (notBeforeOfLocal) q = q.gte("sent_at", notBeforeOfLocal);
      const { data, error } = await q.order("sent_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(error.message);
      return typeof data?.body === "string" ? data.body : null;
    },
    async loadEnrollmentEvents(enrollmentId) {
      const { data, error } = await admin
        .from("followup_enrollment_events")
        .select("node_id, idempotency_key, event_type, payload")
        .eq("enrollment_id", enrollmentId)
        .order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []).map((row) => ({
        node_id: row.node_id,
        idempotency_key: row.idempotency_key,
        event_type: row.event_type,
        payload:
          row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
            ? (row.payload as Record<string, unknown>)
            : null,
      }));
    },
    async insertEnrollmentEvent(event) {
      const { error } = await admin.from("followup_enrollment_events").insert(event);
      if (error) {
        if (error.code === "23505") return { inserted: false };
        throw new Error(error.message);
      }
      return { inserted: true };
    },
    async applyEnrollmentStep(id,orgId,patch,event){
      const revision=revisions.get(id);if(revision===undefined) throw new StaleServiceBoundaryError();
      const {data,error}=await admin.rpc("fn_followup_apply_step",{p_org:orgId,p_id:id,p_revision:revision,p_patch:patch,p_event:event});
      if(error?.code==="23505") return;
      if(isFollowupCasRecusado(error)) throw new StaleServiceBoundaryError();
      if(error) throw error;revisions.set(id,Number(data));
    },
    async updateEnrollment(id, orgId, patch) {
      const revision=revisions.get(id);
      if(revision===undefined) throw new StaleServiceBoundaryError();
      const {data,error}=await admin.rpc("fn_followup_patch",{p_org:orgId,p_id:id,p_revision:revision,p_patch:patch});
      if(isFollowupCasRecusado(error)) throw new StaleServiceBoundaryError();
      if(error) throw erroDoPatch(error);
      revisions.set(id,Number(data));
    },
    async loadFlowPointerName(orgId, pointerId) {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("name")
        .eq("organization_id", orgId)
        .eq("id", pointerId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.name ?? null;
    },
    async insertDeadInboxItem(item) {
      const { error } = await admin.from("agent_inbox_items").insert({
        organization_id: item.organization_id,
        kind: "followup_dead",
        severity: "warn",
        title: item.title,
        body: item.body,
        ref_kind: "followup_enrollment",
        ref_id: item.ref_id,
      });
      if (error) throw new Error(error.message);
    },
    async criarTarefaInterna(item) {


      const { data: lead, error: leadErr } = await admin
        .from("crm_leads")
        .select("id")
        .eq("organization_id", item.organization_id)
        .eq("contact_id", item.contact_id)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (leadErr) throw new Error(leadErr.message);

      const resultado = await criarTarefaNoCrm(portaDaAplicacao(), {
        organizationId: item.organization_id,
        titulo: item.config.titulo,
        venceEmDias: item.config.vence_em_dias,
        atribuirA: item.config.atribuir_a,
        prioridade: item.config.prioridade,
        leadId: (lead as { id: string } | null)?.id ?? null,
        contactId: item.contact_id,
        descricao: null,
        origem: `followup:${item.enrollment_id}`,
      });
      if (!resultado.ok) {
        logger.warn("followup_internal_task_skipped", {
          organization_id: item.organization_id,
          enrollment_id: item.enrollment_id,
          motivo: resultado.codigo,
        });
      }
    },

    async moverLeadNoFunil(item) {
      const { data: stage, error: stageErr } = await admin
        .from("crm_stages")
        .select("pipeline_id")
        .eq("organization_id", item.organization_id)
        .eq("id", item.config.stage_id)
        .maybeSingle();
      if (stageErr) throw new Error(stageErr.message);
      if (!stage) throw new Error("etapa_destino_inexistente");

      const { data: lead, error } = await admin
        .from("crm_leads")
        .select("id")
        .eq("organization_id", item.organization_id)
        .eq("contact_id", item.contact_id)
        .eq("pipeline_id", stage.pipeline_id)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!lead) {

        logger.warn("followup_move_lead_skipped", {
          organization_id: item.organization_id,
          enrollment_id: item.enrollment_id,
          motivo: "sem_negocio_no_funil",
        });
        return;
      }
      const handlerCtx: HandlerCtx = {
        organization_id: item.organization_id,
        actor: { type: "webhook_source", id: `followup:${item.enrollment_id}` },
        requestId: `followup:${item.enrollment_id}`,
      };


      const motivo = item.config.lost_reason?.trim();
      await moveLeadHandler(
        admin,
        handlerCtx,
        lead.id,
        motivo ? { to_stage_id: item.config.stage_id, lost_reason: motivo } : { to_stage_id: item.config.stage_id },
      );
    },
    /**
     * #2065 — nó `edit_lead_tag`: a MESMA ação `add_tag` do motor de automação,
     * pelo MESMO registro (`getAction`) — merge idempotente, evento …
     */
    async editarTagDoLead(item) {
      const { data: lead, error } = await admin
        .from("crm_leads")
        .select("*")
        .eq("organization_id", item.organization_id)
        .eq("contact_id", item.contact_id)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);

      const context: Record<string, unknown> = {};
      if (lead) {
        context.lead = lead;
      } else {


        const { data: contato, error: contactErrLocal } = await admin
          .from("contacts")
          .select("*")
          .eq("organization_id", item.organization_id)
          .eq("id", item.contact_id)
          .maybeSingle();
        if (contactErrLocal) throw new Error(contactErrLocal.message);
        if (contato) context.contact = contato;
      }

      const acao = getAction("add_tag");
      if (!acao) throw new Error("add_tag_nao_registrada");
      const resultado = await acao.execute(
        {
          admin,
          organizationId: item.organization_id,


          ruleId: "",
          ruleName: "Follow-up flow",
          event: {} as EventRow,
          context,
          requestId: `followup:${item.enrollment_id}`,
        },
        { tags: item.config.tags },
      );
      if (resultado.status === "failed") {
        throw new Error(resultado.error ?? "add_tag_failed");
      }
    },
    async abrirAvisoRecuperacaoEsgotada(item) {


      const { data: appointment, error: appointmentErr } = await admin
        .from("calendar_appointments")
        .select("contact_id")
        .eq("organization_id", item.organization_id)
        .eq("id", item.appointment_id)
        .maybeSingle();
      if (appointmentErr) throw new Error(appointmentErr.message);

      const contactIdLocal = (appointment as { contact_id: string | null } | null)?.contact_id ?? null;
      if (contactIdLocal) {
        const { data: contato, error: contactErrLocal2 } = await admin
          .from("contacts")
          .select("is_anonymized")
          .eq("organization_id", item.organization_id)
          .eq("id", contactIdLocal)
          .maybeSingle();


        if (contactErrLocal2) throw new Error(contactErrLocal2.message);
        if ((contato as { is_anonymized: boolean | null } | null)?.is_anonymized === true) return;
      }

      const { error } = await admin.from("agent_inbox_items").insert({
        organization_id: item.organization_id,


        kind: "appointment_recovery_review",
        severity: "warn",
        title: "Customer missed the appointment and didn't reply to the recovery",
        body:
          "The re-engagement messages after the no-show were sent and the customer didn't reply. Decide the next step and move the card in the pipeline.",
        ref_kind: "appointment",
        ref_id: item.appointment_id,
        appointment_revision: item.appointment_revision,
      });


      if (error && error.code !== "23505") throw new Error(error.message);
    },
    async persistirRespostaFollowup(input) {
      await persistirRespostaFollowupSupabase(admin, input);
    },
  };
}
