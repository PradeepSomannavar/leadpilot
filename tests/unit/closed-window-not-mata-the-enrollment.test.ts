import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";
import { runFollowupTick, type AdminClient, type FollowupJobRequest } from "@/lib/followup/engine";
import type { FlowGraph } from "@/lib/followup/graph-schema";
import {
  ACTION_DEFERRED_EVENT,
  MAX_ACTION_RECHECKS,
  type EnrollmentEventRef,
  type EnrollmentRow,
} from "@/lib/followup/node-handlers";
import { completeTurnForEnrollment, type TurnBridgeAdminClient } from "@/lib/followup/turn-bridge";

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";


const FRIDAY_18_H = new Date("2026-09-18T21:00:00.000Z");
const SECOND_09_H = new Date("2026-09-21T12:00:00.000Z");

const WINDOW_OPEN = { status: "sent", outcome: { kind: "sent" }, trace: [] };
const chain = vi.fn(async (argsLocal: Record<string, unknown>) => WINDOW_OPEN as unknown as Record<string, unknown>);
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({
  runBeforeSend: (args: Record<string, unknown>) => chain(args),
}));

vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));

vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", () => ({
  getLeadContext: vi.fn(async () => ({
    ok: true,
    context: { contact: { is_blocked: false } },
    lgpd: { isAnonymized: false, isProspecting: false, legalBasis: {} },
  })),
}));



const scheduleCronJob = vi.fn(async () => undefined);
vi.mock("@/lib/agent-engine/cron/scheduler", () => ({ scheduleCronJob }));

const boundary = {
  organization_id: ORG,
  contact_id: LEAD,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

function job(payload: Record<string, unknown>): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: LEAD,
    kind: "followup_turn",
    source_event_id: null,
    payload: { ...payload, service_boundary: boundary },
    status: "running",
    priority: 0,
    run_after: FRIDAY_18_H,
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    locked_by: "w1",
    locked_at: FRIDAY_18_H,
    created_at: FRIDAY_18_H,
  } as JobRow;
}

function fakePool() {
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number }> => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (/from conversations/.test(sql)) return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };

    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "a1", status: "active" }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { query } as never;
}

const PAYLOAD_OF_FLOW = {
  followup_enrollment_id: "11111111-1111-4111-8111-111111111111",
  node_id: "a1",
  purpose: "send_message",
  fixed_body: "oi, tudo bem?",
};

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

beforeEach(() => {
  chain.mockReset();
  chain.mockImplementation(async () => WINDOW_OPEN as unknown as Record<string, unknown>);
  scheduleCronJob.mockClear();
});

function depsWithCallback() {
  const completeFollowUpTurn = vi.fn(async () => undefined);
  const deps = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    channel: () => ({ send: vi.fn(async () => ({ ok: true })) }),
    completeFollowupTurn: completeFollowUpTurn,
  } as never;
  return { deps, completeFollowupTurn: completeFollowUpTurn };
}

describe("the sending shift returns the DELAY to the enrollment", () => {
  it("⭐ closed window: the enrollment is notified when it opens", async () => {
    chain.mockImplementation(async () => ({
      status: "vetoed",
      code: "outside_window",
      nextAllowedAt: SECOND_09_H,
      trace: [],
    }) as unknown as Record<string, unknown>);
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD_OF_FLOW), fakePool(), { workerId: "w1" });

    expect(completeFollowUpTurn, "o adiamento não voltou para o enrollment").toHaveBeenCalledTimes(1);
    const entry = (completeFollowUpTurn.mock.calls[0] as unknown[])[1] as {
      result: { kind: string; until?: Date };
    };
    expect(entry.result.kind).toBe("deferred");
    expect(entry.result.until?.toISOString()).toBe(SECOND_09_H.toISOString());
  });

  it("positive control: with the window OPEN the same path reports 'sent'", async () => {


    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD_OF_FLOW), fakePool(), { workerId: "w1" });

    expect(chain).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
    const entry = (completeFollowUpTurn.mock.calls[0] as unknown[])[1] as { result: { kind: string } };
    expect(entry.result.kind).toBe("sent");
  });
});

const GRAPH: FlowGraph = {
  nodes: [
    { id: "a1", type: "action", label: "Message", position: { x: 0, y: 0 }, config: { mode: "text", body: "oi" } },
    { id: "e1", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "a1-e1", source: "a1", target: "e1", priority: 0, condition: { type: "always" } }],
};

const GRAPH_CONFIRMATION: FlowGraph = {
  nodes: [
    {
      id: "m1",
      type: "match_reply",
      label: "Confere o nome",
      position: { x: 0, y: 0 },
      config: {
        branches: [{ id: "ok", label: "Ok", op: "eq", pattern: "sim" }],
        grace_timeout_ms: 900_000,
        save_to: { kind: "contact_name" },
        if_exists: "confirm",
      },
    },
    { id: "e1", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "m1-e1", source: "m1", target: "e1", priority: 0, condition: { type: "always" } }],
};

interface EventRecorded {
  node_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  idempotency_key: string | null;
}


function store(initial: Partial<EnrollmentRow> = {}, graph: FlowGraph = GRAPH) {
  let now = FRIDAY_18_H;
  const enrollment: EnrollmentRow = {
    id: "enr-1",
    organization_id: ORG,
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: LEAD,
    conversation_id: null,
    current_node_id: graph.nodes[0]!.id,
    status: "active",
    next_eval_at: FRIDAY_18_H.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 0,
    outcome: null,
    cancel_reason: null,
    started_at: FRIDAY_18_H.toISOString(),
    completed_at: null,
    updated_at: FRIDAY_18_H.toISOString(),
    ...initial,
  };
  const events: EventRecorded[] = [];
  const jobs: FollowupJobRequest[] = [];
  const notices: Array<{ title: string; body: string }> = [];

  const db: TurnBridgeAdminClient & AdminClient = {
    async claimDueEnrollments() {
      const won = enrollment.next_eval_at !== null && Date.parse(enrollment.next_eval_at) <= now.getTime();
      const walking = enrollment.status === "active" || enrollment.status === "waiting_reply";
      return won && walking ? [{ ...enrollment }] : [];
    },
    async loadEnrollmentById() {
      return { ...enrollment };
    },
    async loadFlowGraph() {
      return graph;
    },
    async loadLeadFacts() {
      return { lead_stage: null, tags: [] };
    },
    async loadEnrollmentEvents() {
      return events.map((e): EnrollmentEventRef => ({
        node_id: e.node_id,
        idempotency_key: e.idempotency_key,
        event_type: e.event_type,
        payload: e.payload,
      }));
    },
    async loadLastInboundBody() {
      return null;
    },
    async insertEnrollmentEvent(event) {
      if (events.some((e) => e.idempotency_key !== null && e.idempotency_key === event.idempotency_key)) {
        return { inserted: false };
      }
      events.push({
        node_id: event.node_id,
        event_type: event.event_type,
        payload: event.payload,
        idempotency_key: event.idempotency_key,
      });
      return { inserted: true };
    },
    async updateEnrollment(id, org, patch) {
      Object.assign(enrollment, patch);
    },
    async loadFlowPointerName() {
      return "Fluxo de teste";
    },
    async insertDeadInboxItem(item) {
      notices.push({ title: item.title, body: item.body });
    },
    async persistirRespostaFollowup() {

    },
  };

  return {
    db,
    enrollment,
    events,
    jobs,
    avisos: notices,
    relogio: () => now,
    avancaPara: (when: Date) => {
      now = when;
    },
    tick: () => runFollowupTick({ db, clock: () => now, enqueueJob: async (j) => void jobs.push(j) }),
  };
}

describe("the bridge PARKS the enrollment instead of leaving it rechecking", () => {
  it("⭐ records the postponement and takes the next look at the window opening — without moving forward or completing", async () => {
    const l = store({ current_node_id: "a1", steps_taken: 4 });

    await completeTurnForEnrollment(
      l.db,
      ORG,
      "enr-1",
      "a1",
      { kind: "deferred", until: SECOND_09_H, reason: "outside_window" },
      () => FRIDAY_18_H,
      "job-1",
    );

    expect(l.events).toHaveLength(1);
    expect(l.events[0]!.event_type).toBe(ACTION_DEFERRED_EVENT);

    expect(l.events[0]!.idempotency_key).not.toBe("a1:4");
    expect(l.enrollment.next_eval_at).toBe(SECOND_09_H.toISOString());
    expect(l.enrollment.current_node_id).toBe("a1");
    expect(l.enrollment.status).toBe("active");
    expect(l.enrollment.steps_taken).toBe(4);
  });

  it("the SAME job postponing twice is just a postponement (post-crash retry)", async () => {
    const l = store({ current_node_id: "a1", steps_taken: 4 });
    const postpone = () =>
      completeTurnForEnrollment(
        l.db,
        ORG,
        "enr-1",
        "a1",
        { kind: "deferred", until: SECOND_09_H, reason: "outside_window" },
        () => FRIDAY_18_H,
        "job-1",
      );

    await postpone();
    await postpone();

    expect(l.events).toHaveLength(1);
  });

  it("in the confirmation question, the grace period only starts AFTER the window opens", async () => {


    const l = store({ current_node_id: "m1", steps_taken: 2 }, GRAPH_CONFIRMATION);

    await completeTurnForEnrollment(
      l.db,
      ORG,
      "enr-1",
      "m1",
      { kind: "deferred", until: SECOND_09_H, reason: "outside_window" },
      () => FRIDAY_18_H,
      "job-1",
    );

    expect(l.enrollment.next_eval_at).toBe(new Date(SECOND_09_H.getTime() + 900_000).toISOString());
  });
});

describe("the dead-man of action measures idleness, does not wait", () => {
  it("⭐ the entire weekend passes and the enrollment is still alive on the sending node", async () => {
    const l = store();


    await l.tick();
    expect(l.jobs).toHaveLength(1);
    expect(l.events.map((e) => e.event_type)).toEqual(["turn_enqueued"]);


    await completeTurnForEnrollment(
      l.db,
      ORG,
      "enr-1",
      "a1",
      { kind: "deferred", until: SECOND_09_H, reason: "outside_window" },
      l.relogio,
      "job-1",
    );


    for (let i = 0; i < 400 && l.relogio().getTime() < SECOND_09_H.getTime(); i++) {
      const summary = await l.tick();
      expect(summary.dead, `enrollment morto ${i} ticks depois do adiamento`).toBe(0);
      const next = l.enrollment.next_eval_at;
      const jump = next !== null ? Math.max(Date.parse(next), l.relogio().getTime() + 60_000) : l.relogio().getTime() + 60_000;
      l.avancaPara(new Date(Math.min(jump, SECOND_09_H.getTime())));
    }

    expect(l.enrollment.status).toBe("active");
    expect(l.enrollment.current_node_id).toBe("a1");
    expect(l.avisos, "abriu aviso de 'parou de tentar' para quem só esperava a janela").toHaveLength(0);

    expect(l.jobs).toHaveLength(1);
  });

  it("⭐ consecutive postponements DO NOT add up against the budget — each one is proof of new life", async () => {
    const l = store();
    await l.tick();

    for (let returns = 0; returns < MAX_ACTION_RECHECKS + 2; returns++) {
      const opening = new Date(l.relogio().getTime() + 3_600_000);
      await completeTurnForEnrollment(
        l.db,
        ORG,
        "enr-1",
        "a1",
        { kind: "deferred", until: opening, reason: "outside_window" },
        l.relogio,
        `job-${returns}`,
      );
      expect(l.enrollment.next_eval_at, `volta ${returns}: o motor não estacionou`).toBe(opening.toISOString());
      l.avancaPara(opening);
      const summary = await l.tick();
      expect(summary.dead, `enrollment morto no ${returns + 1}º adiamento, com o worker vivo`).toBe(0);
    }

    expect(l.enrollment.status).toBe("active");
    expect(l.avisos).toHaveLength(0);
  });

  it("control: without any postponement, the dead-man continues killing the turn that never closes", async () => {


    const l = store();
    await l.tick();
    for (let i = 0; i < MAX_ACTION_RECHECKS + 2 && l.enrollment.status === "active"; i++) {
      const next = l.enrollment.next_eval_at;
      if (next !== null) l.avancaPara(new Date(Date.parse(next)));
      await l.tick();
    }

    expect(l.enrollment.status).toBe("dead");
    expect(l.enrollment.cancel_reason).toBe("action_turn_never_completed");
    expect(l.avisos).toHaveLength(1);
  });

  it("control: after a postponement, the budget starts over — and still ends", async () => {
    const l = store();
    await l.tick();
    await completeTurnForEnrollment(
      l.db,
      ORG,
      "enr-1",
      "a1",
      { kind: "deferred", until: SECOND_09_H, reason: "outside_window" },
      l.relogio,
      "job-1",
    );
    l.avancaPara(SECOND_09_H);

    for (let i = 0; i < MAX_ACTION_RECHECKS + 3 && l.enrollment.status === "active"; i++) {
      const next = l.enrollment.next_eval_at;
      if (next !== null) l.avancaPara(new Date(Math.max(Date.parse(next), l.relogio().getTime())));
      await l.tick();
    }

    expect(l.enrollment.status).toBe("dead");
    expect(l.enrollment.cancel_reason).toBe("action_turn_never_completed");
  });
});
