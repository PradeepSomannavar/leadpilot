import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
/**
 * Node handlers for the follow-up flow engine (Task 4.1) — PURE, no DB access.
 * `engine.ts` owns the tick/DB orchestration;
 */
import { NO_REPLY_BRANCH_ID, REPEAT_BODY_BRANCH_ID, REPEAT_DONE_BRANCH_ID, nodeBranches } from "./graph-schema";
import type { FlowEdge, FlowNode, ReplySaveTo } from "./graph-schema";
import { avaliarDataRelativa, ehOpDeData, type OpDeData } from "./condicao-por-data";
import { parseReplyCount } from "./parse-count";
import { janelaDaEspera, primeiroInstanteNoHorario } from "./espera-no-horario";
import { clampEspera, esperaPlanejadaDe, type EsperaAdaptativa } from "./timing-plan";
import { fraseDeConfirmacao } from "./vocabulario";

export type EnrollmentStatus =
  | "active"
  | "waiting_reply"
  /**
   * Espera longa imune à resposta (nó `wait` com `immune_to_reply`).
   *
   * TEM relógio como `active` — é o `next_eval_at` que a acorda —, mas está
   * fora de `LIVE_STATUSES` em `reactivity.ts`, então a mensagem do contato não
   * a cancela nem corta o timer, e fora do índice único anti-spam, então o
   * contato continua podendo entrar noutra cadência enquanto dorme.
   */
  | "dormente"
  | "paused_handoff"
  /**
   * Pausa pedida por uma pessoa (0145, `STATUS_PAUSA_MANUAL` em `intervencao.ts`).
   * Sem relógio e fora de `LIVE_STATUSES`: a mensagem comum não a acorda — quem a
   * retoma é quem pausou. O opt-out a alcança (`reactivity.ts`). Faltava neste
   * tipo desde a 0145, e foi por isso que a lista do opt-out pôde esquecê-la sem
   * o compilador ter como apontar.
   */
  | "paused_manual"
  /**
   * Roteiro de atendimento em andamento (0394). Conduzido pelo TURNO, não pelo
   * relógio: o motor de follow-up nunca o reclama (o claim filtra
   * `active|waiting_reply`). Está aqui porque o opt-out o alcança
   * (`reactivity.ts`) e o cancelamento pela fila o encerra.
   */
  | "coletando"
  | "completed"
  | "cancelled"
  | "dead";

export type EnrollmentOutcome = "converted" | "replied" | "exhausted" | "opted_out" | "handoff";

/**
 * Snapshot of a `followup_enrollments` row — plain data (not tied to any DB
 * client) so both the pg-backed test adapter and a future supabase-js adapter …
 */
export interface EnrollmentRow {
  service_boundary?: ServiceBoundary | null;
  revision?: number;
  appointment_id?: string | null;
  appointment_revision?: number | null;
  id: string;
  organization_id: string;
  pointer_id: string;
  version_id: string;
  contact_id: string;
  conversation_id: string | null;
  current_node_id: string;
  status: EnrollmentStatus;
  next_eval_at: string | null;
  claimed_until: string | null;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  steps_taken: number;
  outcome: EnrollmentOutcome | null;
  cancel_reason: string | null;
  started_at: string;
  completed_at: string | null;
  updated_at: string;

  timing_plan?: unknown;
}

/** Minimal typed facts a `condition` node can check — loaded by the engine, never guessed. */
export interface LeadFacts {

  fuso?: string | null;
  lead_stage: string | null;

  tags: string[];
  steps_taken: number;

  last_outcome: string | null;
  contact_name?: string | null;
  custom_fields?: Record<string, unknown>;
}

/** Reference to a `followup_enrollment_events` row — only what `resolveWaitPhase` needs. */
export interface EnrollmentEventRef {
  node_id: string | null;
  idempotency_key: string | null;
  event_type?: string | null;
  payload?: Record<string, unknown> | null;
}

export type NodeResult =


  | { kind: "advance"; next_node_id: string; next_eval_at: Date; reason?: "plan_timeout"; repeat?: { index: number; total: number }; class?: string }
  // stays on the node. `wake_status` parks `match_reply` in waiting_reply without a job.
  | { kind: "wait"; next_eval_at: Date; wake_status?: "active" | "waiting_reply" | "dormente" }
  | {
      kind: "enqueue_turn";
      purpose: "send_message" | "classify" | "plan_timing";
      wake_status: "active" | "waiting_reply";
      fixed_body?: string;
    }
  // action recheck: the send turn is already in flight; stay put WITHOUT re-enqueuing (anti-dup-send).
  | { kind: "recheck"; next_eval_at: Date }
  // action dead-man: the turn never completed after MAX_ACTION_RECHECKS — give up (engine routes to markDead).
  | { kind: "dead"; reason: string }
  // outcome is nullable for the 'custom' end-node case (cancel_reason carries the note instead).
  | { kind: "complete"; outcome: EnrollmentOutcome | null; cancel_reason?: string }
  | { kind: "fail"; error: string };

/** Backoff ladder indexed by `attempts - 1` (clamped to the last slot) — 30s..1h. */
export const BACKOFF_MS = [30_000, 60_000, 300_000, 900_000, 3_600_000] as const;

/** Recheck cadence while an action's send turn is in flight — how long the engine waits before
 *  looking again to see if the turn landed. Imported by engine.ts for the enqueue next_eval_at too. */
export const ACTION_RECHECK_MS = 5 * 60_000;


export const ACTION_RECHECK_MAX_MS = 60 * 60_000;

/**
 * Dead-man bound: idle rechecks tolerated on an action node before a turn that never completes
 * (worker down / permanently failing) is markDead — never re-enqueues, never waits forever.
 */
export const MAX_ACTION_RECHECKS = 14;


export function destinoJaPreenchido(lead: LeadFacts, saveTo: ReplySaveTo): boolean {
  if (saveTo.kind === "contact_name") return Boolean(lead.contact_name?.trim());
  const v = lead.custom_fields?.[saveTo.key];
  if (typeof v === "string") return v.trim().length > 0;
  return v !== undefined && v !== null && v !== "";
}


export function ehConfirmacao(body: string): boolean {
  const t = body.trim().toLowerCase();
  return /^(sim|s|yes|ok|isso|correto|confirmo|confirmar|pode)([.!]?)$/.test(t) || t === "isso mesmo";
}

function modeIfAlreadyExists(node: Extract<FlowNode, { type: "match_reply" }>): "skip" | "overwrite" | "confirm" {
  return node.config.if_exists ?? "overwrite";
}

export function atrasoDoRecheck(rechecksAlreadyDone: number): number {
  const step = Math.max(0, rechecksAlreadyDone);
  return Math.min(ACTION_RECHECK_MS * 2 ** step, ACTION_RECHECK_MAX_MS);
}

/**
 * O evento que o turno grava quando o envio foi ADIADO para um instante CONHECIDO
 * — janela fechada (anti-ban, ou a faixa do próprio agente), e não defeito.
 */
export const EVENTO_ACAO_ADIADA = "action_deferred";


export const EVENTO_CLASSIFICACAO_ESPERANDO = "classify_waiting";


export function rechecksOciososDaAcao(events: EnrollmentEventRef[], nodeId: string): number {
  let n = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.node_id !== nodeId) break;
    if (event.event_type === EVENTO_ACAO_ADIADA || event.event_type === EVENTO_TURNO_DESCARTADO) return n;
    n++;
  }
  return n;
}


export const EVENTO_TURNO_DESCARTADO = "turn_discarded";


export function turnoDaAcaoDescartado(events: EnrollmentEventRef[], nodeId: string): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const eventLocal = events[i]!;
    if (eventLocal.node_id !== nodeId) return false;
    if (eventLocal.event_type === EVENTO_TURNO_DESCARTADO) return true;
    if (eventLocal.event_type === "turn_enqueued") return false;
  }
  return false;
}


export const MAX_PLAN_RECHECKS = 3;

export type EdgeMatch =
  | { type: "always" }
  | { type: "class_match"; value: string }
  | { type: "cond_result"; value: boolean }
  | { type: "branch"; branch_id: string };


export function classEdgeMatch(
  node: Extract<FlowNode, { type: "ai_classify" | "match_reply" }>,
  classValue: string,
): EdgeMatch {
  const branch = nodeBranches(node).find(
    (b) => b.kind === "match" && (b.label === classValue || b.id === classValue),
  );
  return branch?.condition.type === "branch"
    ? { type: "branch", branch_id: branch.condition.branch_id }
    : { type: "class_match", value: classValue };
}

/**
 * Picks the outbound edge from `from`: highest `priority` first, exact
 * condition match tried first, `always` as fallback. `null` if nothing fits.
 */
export function selectEdge(edges: FlowEdge[], from: string, match: EdgeMatch): FlowEdge | null {
  const candidates = edges.filter((e) => e.source === from).slice().sort((a, b) => b.priority - a.priority);

  const exact = candidates.find((e) => {
    switch (match.type) {
      case "always":
        return e.condition.type === "always";
      case "class_match":
        return e.condition.type === "class_match" && e.condition.value === match.value;
      case "cond_result":
        return e.condition.type === "cond_result" && e.condition.value === match.value;
      case "branch":
        return e.condition.type === "branch" && e.condition.branch_id === match.branch_id;
    }
  });
  if (exact) return exact;

  if (match.type !== "always") {
    const fallback = candidates.find((e) => e.condition.type === "always");
    if (fallback) return fallback;
  }
  return null;
}

/**
 * A `wait` node is entered twice: once to start the timer (writes the
 * generic step event), once after `next_eval_at` elapses to advance.
 */
export function occupancyEventCount(events: EnrollmentEventRef[], nodeId: string): number {
  let n = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]!.node_id !== nodeId) break;
    n++;
  }
  return n;
}


export function actionTurnCompleted(events: EnrollmentEventRef[], nodeId: string): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]!.node_id !== nodeId) break;
    if (events[i]!.event_type === "action_sent") return true;
  }
  return false;
}

export function repeatTakenFromEvents(events: EnrollmentEventRef[], nodeId: string): number {
  return events.filter(
    (e) => e.node_id === nodeId && typeof e.payload?.repeat_index === "number",
  ).length;
}

export function repeatTotalFromEvents(events: EnrollmentEventRef[], nodeId: string): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const total = events[i]!.payload?.repeat_total;
    if (events[i]!.node_id === nodeId && typeof total === "number") return total;
  }
  return null;
}

export function latestRepeatIndex(events: EnrollmentEventRef[]): { index: number; total: number } | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const index = events[i]!.payload?.repeat_index;
    const total = events[i]!.payload?.repeat_total;
    if (typeof index === "number" && typeof total === "number") return { index, total };
  }
  return null;
}

export function resolveWaitPhase(events: EnrollmentEventRef[], nodeId: string, stepsTaken: number): boolean {
  const priorKey = `${nodeId}:${stepsTaken - 1}`;
  return events.some((e) => e.node_id === nodeId && e.idempotency_key === priorKey);
}


export function pisoDoInboundDaEspera(
  node: Extract<FlowNode, { type: "match_reply" }>,
  events: EnrollmentEventRef[],
  fallback: string,
): string {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.node_id !== node.id) continue;
    if (e.event_type !== "wait_started") continue;
    const next = e.payload?.next_eval_at;
    if (typeof next !== "string") break;
    const start = Date.parse(next) - node.config.grace_timeout_ms;
    if (Number.isFinite(start)) return new Date(start).toISOString();
    break;
  }
  return fallback;
}


function valueOfSteps(value: string | number): string | number {
  if (typeof value === "number") return value;
  const clean = value.trim();
  const n = Number(clean);
  return clean !== "" && Number.isFinite(n) ? n : value;
}


const EVENTS_OF_OUTCOME = new Set(["ai_classified", "node_advanced"]);


export function ultimoDesfechoDe(events: EnrollmentEventRef[]): string | null {
  for (const eventLocal2 of [...events].reverse()) {
    if (!EVENTS_OF_OUTCOME.has(eventLocal2.event_type ?? "")) continue;
    const classValueLocal = eventLocal2.payload?.class;
    if (typeof classValueLocal === "string" && classValueLocal.length > 0) return classValueLocal;
  }
  return null;
}

function evaluateCheck(
  check: {
    field: "lead_stage" | "tag" | "steps_taken" | "last_outcome" | "lead_date";
    op: "eq" | "neq" | "gte" | "lte" | "contains" | OpDeData;
    value: string | number;
    key?: string;
  },
  lead: LeadFacts,
  now: Date,
): boolean {


  if (check.field === "lead_date") {
    if (!ehOpDeData(check.op) || !check.key) return false;
    return avaliarDataRelativa({
      valor: lead.custom_fields?.[check.key],
      op: check.op,
      dias: check.value,
      agora: now,
      fuso: lead.fuso,
    });
  }


  if (ehOpDeData(check.op)) return false;

  const actual: string | number | null | string[] =
    check.field === "lead_stage" ? lead.lead_stage
    : check.field === "tag" ? lead.tags
    : check.field === "steps_taken" ? lead.steps_taken
    : lead.last_outcome;

  if (Array.isArray(actual)) {

    const included = actual.includes(String(check.value));
    if (check.op === "eq" || check.op === "contains") return included;
    if (check.op === "neq") return !included;
    return false;
  }


  if (actual === null) return false;
  const expected = check.field === "steps_taken" ? valueOfSteps(check.value) : check.value;
  switch (check.op) {
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "contains":
      return typeof actual === "string" && typeof expected === "string" && actual.includes(expected);
  }
}


export function evaluateCondition(
  config: Extract<FlowNode, { type: "condition" }>["config"],
  lead: LeadFacts,
  nowLocal: Date,
): boolean {
  const results = config.checks.map((check) => evaluateCheck(check, lead, nowLocal));
  return config.combinator === "and" ? results.every(Boolean) : results.some(Boolean);
}

/**
 * Pure per-node decision. `waitElapsed` is resolved by the engine (via
 * `resolveWaitPhase` against real events) BEFORE calling this — optional so …
 */
export function processNode(input: {
  node: FlowNode;
  edges: FlowEdge[];
  enrollment: EnrollmentRow;
  lead: LeadFacts;
  clock: () => Date;
  waitElapsed?: boolean;
  wokeEarly?: boolean;
  /** Last inbound `messages.body` for this contact/conversation — engine loads on `match_reply` + wokeEarly. */
  lastInboundBody?: string;
  /**
   * action occupancy guard: a `turn_enqueued` event for THIS stay on the action node already
   * exists (an entry/recheck happened before).
   */
  actionEnqueued?: boolean;
  /** action dead-man counter: number of events already accumulated on this action node — used to
   *  bound rechecks so a turn that never completes routes to `dead` instead of looping forever. */
  actionRecheckCount?: number;

  actionCompleted?: boolean;

  smartWaits?: EsperaAdaptativa[];

  planEnqueued?: boolean;

  planRecheckCount?: number;

  repeatTaken?: number;

  repeatTotal?: number | null;

  proximo?: FlowNode | null;
}): NodeResult {
  const {
    node,
    edges,
    enrollment,
    clock,
    lead,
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
    proximo: nextLocal,
  } = input;

  switch (node.type) {
    case "trigger": {
      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `trigger node "${node.id}" has no outbound edge` };



      const needsPlan = (smartWaits?.length ?? 0) > 0 && (enrollment.timing_plan ?? null) === null;
      if (!needsPlan) {
        return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
      }
      if (!planEnqueued) {
        return { kind: "enqueue_turn", purpose: "plan_timing", wake_status: "active" };
      }
      if ((planRecheckCount ?? 0) >= MAX_PLAN_RECHECKS) {


        return { kind: "advance", next_node_id: edge.target, next_eval_at: clock(), reason: "plan_timeout" };
      }
      return { kind: "recheck", next_eval_at: new Date(clock().getTime() + ACTION_RECHECK_MS) };
    }

    case "wait": {


      if (wokeEarly) {
        const edge = selectEdge(edges, node.id, { type: "always" });
        if (!edge) return { kind: "fail", error: `wait node "${node.id}" has no outbound edge after elapsing` };
        return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
      }
      const windowOfIn =
        node.config.mode === "fixed" ? janelaDaEspera(node.config.ate_o_horario, lead.fuso) : null;
      if (!waitElapsed) {

        const planned = node.config.mode === "smart" ? esperaPlanejadaDe(enrollment.timing_plan, node.id) : null;
        const durationMs =
          node.config.mode === "fixed"
            ? node.config.duration_ms
            : planned === null
              ? node.config.max_ms
              : clampEspera(planned.escolhido_ms, node.config.min_ms, node.config.max_ms).escolhido_ms;


        const immune = node.config.mode === "fixed" && node.config.immune_to_reply === true;


        return {
          kind: "wait",
          next_eval_at: primeiroInstanteNoHorario(new Date(clock().getTime() + durationMs), windowOfIn),
          ...(immune ? { wake_status: "dormente" as const } : {}),
        };
      }


      const nowLocal2 = clock();
      const opening = primeiroInstanteNoHorario(nowLocal2, windowOfIn);
      if (opening.getTime() > nowLocal2.getTime()) {
        const immuneLocal = node.config.mode === "fixed" && node.config.immune_to_reply === true;
        return { kind: "wait", next_eval_at: opening, ...(immuneLocal ? { wake_status: "dormente" as const } : {}) };
      }
      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `wait node "${node.id}" has no outbound edge after elapsing` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "condition": {
      if (node.config.branching === "per_check") {


        const hitId = node.config.checks.find((c) => c.id !== undefined && evaluateCheck(c, lead, clock()))?.id;

        const edge =
          hitId === undefined
            ? selectEdge(edges, node.id, { type: "always" })
            : selectEdge(edges, node.id, { type: "branch", branch_id: hitId });
        if (!edge) {
          return {
            kind: "fail",
            error: `condition node "${node.id}" has no edge for branch "${hitId ?? "else"}"`,
          };
        }
        return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
      }
      const result = evaluateCondition(node.config, lead, clock());
      const edge = selectEdge(edges, node.id, { type: "cond_result", value: result });
      if (!edge) return { kind: "fail", error: `condition node "${node.id}" has no matching edge for result ${result}` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "ai_classify": {
      if (!waitElapsed || wokeEarly) {


        return { kind: "enqueue_turn", purpose: "classify", wake_status: "waiting_reply" };
      }


      const edge = selectEdge(edges, node.id, classEdgeMatch(node, NO_REPLY_BRANCH_ID));
      if (!edge) return { kind: "fail", error: `ai_classify node "${node.id}" has no edge for class "no_reply" (fallback also missing)` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock(), class: NO_REPLY_BRANCH_ID };
    }

    case "match_reply": {
      if (!waitElapsed && !wokeEarly) {
        if (node.config.save_to && destinoJaPreenchido(lead, node.config.save_to)) {
          const modeLocal = modeIfAlreadyExists(node);
          if (modeLocal === "skip") {
            const edge = selectEdge(edges, node.id, { type: "always" });
            if (!edge) {
              return { kind: "fail", error: `match_reply node "${node.id}" has no fallback edge to skip` };
            }
            return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
          }
          if (modeLocal === "confirm") {
            const valueLocal =
              node.config.save_to.kind === "contact_name"
                ? (lead.contact_name ?? "").trim()
                : String(lead.custom_fields?.[node.config.save_to.key] ?? "").trim();
            return {
              kind: "enqueue_turn",
              purpose: "send_message",
              wake_status: "waiting_reply",
              fixed_body: fraseDeConfirmacao(
                valueLocal,
                node.config.save_to.kind === "contact_name" ? "contact_name" : "lead_custom",
              ),
            };
          }
        }
        return {
          kind: "wait",
          next_eval_at: new Date(clock().getTime() + node.config.grace_timeout_ms),
          wake_status: "waiting_reply",
        };
      }
      if (wokeEarly) {
        const body = (lastInboundBody ?? "").trim().toLowerCase();


        if (!body) {
          if (!waitElapsed) {
            return {
              kind: "wait",
              next_eval_at: new Date(clock().getTime() + node.config.grace_timeout_ms),
              wake_status: "waiting_reply",
            };
          }
        } else {
          const hit =
            node.config.save_to !== undefined
              ? undefined
              : node.config.branches.find((b) => {
                  const needle = b.pattern.trim().toLowerCase();
                  if (needle.length === 0) return false;
                  return b.op === "eq" ? body === needle : body.includes(needle);
                });
          const edge = hit
            ? selectEdge(edges, node.id, { type: "branch", branch_id: hit.id })
            : selectEdge(edges, node.id, { type: "always" }) ??
              (() => {
                const branchLocal = node.config.branches.find((b) => b.id !== NO_REPLY_BRANCH_ID);
                return branchLocal ? selectEdge(edges, node.id, { type: "branch", branch_id: branchLocal.id }) : null;
              })();
          if (!edge) {
            return {
              kind: "fail",
              error: `match_reply node "${node.id}" has no edge for branch "${hit?.id ?? "else"}" (fallback also missing)`,
            };
          }
          return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
        }
      }
      const edge = selectEdge(edges, node.id, classEdgeMatch(node, NO_REPLY_BRANCH_ID));
      if (!edge) {
        return {
          kind: "fail",
          error: `match_reply node "${node.id}" has no edge for class "no_reply" (fallback also missing)`,
        };
      }
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "repeat": {
      const taken = repeatTaken ?? 0;
      let total = repeatTotal ?? null;
      if (total === null) {
        const parsed = parseReplyCount(lastInboundBody, node.config.max_count);
        if (parsed === null) {
          const edge = selectEdge(edges, node.id, { type: "always" });
          if (!edge) {
            return { kind: "fail", error: `repeat node "${node.id}" has no fallback edge for an unreadable count` };
          }
          return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
        }
        total = parsed;
      }
      if (taken >= total) {
        const edge = selectEdge(edges, node.id, { type: "branch", branch_id: REPEAT_DONE_BRANCH_ID });
        if (!edge) {
          return { kind: "fail", error: `repeat node "${node.id}" has no edge for branch "${REPEAT_DONE_BRANCH_ID}"` };
        }
        return { kind: "advance", next_node_id: edge.target, next_eval_at: clock(), repeat: { index: taken, total } };
      }
      const edge = selectEdge(edges, node.id, { type: "branch", branch_id: REPEAT_BODY_BRANCH_ID });
      if (!edge) {
        return { kind: "fail", error: `repeat node "${node.id}" has no edge for branch "${REPEAT_BODY_BRANCH_ID}"` };
      }
      return {
        kind: "advance",
        next_node_id: edge.target,
        next_eval_at: clock(),
        repeat: { index: taken + 1, total },
      };
    }

    case "collect": {


      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `collect node "${node.id}" has no outbound edge` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "skill": {


      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `skill node "${node.id}" has no outbound edge` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "action": {
      // At-most-once send: enqueue the turn EXACTLY ONCE per occupancy. First entry
      // (no prior occupancy event) enqueues;
      if (!actionEnqueued && !actionCompleted) {
        if (
          nextLocal?.type === "match_reply" &&
          nextLocal.config.save_to &&
          destinoJaPreenchido(lead, nextLocal.config.save_to)
        ) {
          const modeLocal2 = modeIfAlreadyExists(nextLocal);
          if (modeLocal2 === "skip" || modeLocal2 === "confirm") {
            const edge = selectEdge(edges, node.id, { type: "always" });
            if (!edge) return { kind: "fail", error: `action node "${node.id}" has no outbound edge` };
            return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
          }
        }
        return { kind: "enqueue_turn", purpose: "send_message", wake_status: "active" };
      }


      if (actionCompleted) {
        const edge = selectEdge(edges, node.id, { type: "always" });
        if (!edge) return { kind: "fail", error: `action node "${node.id}" has no outbound edge` };
        return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
      }


      if ((actionRecheckCount ?? 0) >= MAX_ACTION_RECHECKS) {
        return { kind: "dead", reason: "action_turn_never_completed" };
      }
      return {
        kind: "recheck",
        next_eval_at: new Date(clock().getTime() + atrasoDoRecheck(actionRecheckCount ?? 0)),
      };
    }

    case "internal_task": {


      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `internal_task node "${node.id}" has no outbound edge` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "move_lead": {


      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `move_lead node "${node.id}" has no outbound edge` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "edit_lead_tag": {


      const edge = selectEdge(edges, node.id, { type: "always" });
      if (!edge) return { kind: "fail", error: `edit_lead_tag node "${node.id}" has no outbound edge` };
      return { kind: "advance", next_node_id: edge.target, next_eval_at: clock() };
    }

    case "end": {
      if (node.config.outcome === "custom") {
        return { kind: "complete", outcome: null, cancel_reason: node.config.note };
      }
      return { kind: "complete", outcome: node.config.outcome };
    }
  }
}
