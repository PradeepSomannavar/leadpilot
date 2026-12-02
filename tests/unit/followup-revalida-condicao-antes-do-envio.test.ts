import { describe, expect, it, vi } from "vitest";

import { condicaoQueGoverna, desvioAntesDoEnvio } from "../../lib/followup/condicao-antes-do-envio";
import { avancarEnrollmentAtivo, type AdminClient, type TickDeps } from "../../lib/followup/engine";
import type { EnrollmentRow, LeadFacts } from "../../lib/followup/node-handlers";
import type { FlowEdge, FlowGraph, FlowNode } from "../../lib/followup/graph-schema";


const STAGE = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const NOW = new Date("2026-10-15T12:00:00.000Z");

function conditionLocal(id = "cond-1", branching?: "per_check"): FlowNode {
  return {
    id,
    type: "condition",
    label: "Está na etapa?",
    position: { x: 0, y: 0 },
    config: {
      combinator: "and",
      ...(branching ? { branching } : {}),
      checks: [{ id: "r1", label: "etapa", field: "lead_stage", op: "eq", value: STAGE }],
    },
  } as unknown as FlowNode;
}

const WAIT = {
  id: "wait-1",
  type: "wait",
  label: "48 h",
  position: { x: 0, y: 0 },
  config: { mode: "fixed", duration_ms: 172_800_000 },
} as unknown as FlowNode;

const SEND = {
  id: "act-1",
  type: "action",
  label: "Cobra",
  position: { x: 0, y: 0 },
  config: { mode: "text", body: "Ainda tem interesse?" },
} as unknown as FlowNode;

const END = {
  id: "fim",
  type: "end",
  label: "End",
  position: { x: 0, y: 0 },
  config: { outcome: "exhausted" },
} as unknown as FlowNode;

function edge(source: string, target: string, condition: FlowEdge["condition"]): FlowEdge {
  return { id: `${source}->${target}`, source, target, priority: 0, condition };
}


const NODES = [conditionLocal(), WAIT, SEND, END];
const EDGES = [
  edge("cond-1", "wait-1", { type: "cond_result", value: true }),
  edge("cond-1", "fim", { type: "cond_result", value: false }),
  edge("wait-1", "act-1", { type: "always" }),
];

function lead(stage: string | null): LeadFacts {
  return { lead_stage: stage, tags: [], steps_taken: 2, last_outcome: null };
}

describe("condicaoQueGoverna — climbs the edges, crossing waits", () => {
  it("finds the condition through waiting, and knows that the path was Yes", () => {
    const governa = condicaoQueGoverna(NODES, EDGES, "act-1");
    expect(governa?.condicao.id).toBe("cond-1");
    expect(governa?.esperado).toBe(true);
  });

  it("condition directly linked to shipping is also found", () => {
    const edges = [edge("cond-1", "act-1", { type: "cond_result", value: true })];
    expect(condicaoQueGoverna([conditionLocal(), SEND], edges, "act-1")?.esperado).toBe(true);
  });

  it("sending reached by TWO paths returns null (there is no condition that governs it)", () => {
    const edges = [...EDGES, edge("fim", "act-1", { type: "always" })];
    expect(condicaoQueGoverna(NODES, edges, "act-1")).toBeNull();
  });

  it("classification on path returns null (own and most recent decision)", () => {
    const classify = {
      id: "cls",
      type: "ai_classify",
      label: "c",
      position: { x: 0, y: 0 },
      config: { classes: ["a"], grace_timeout_ms: 900_000, target: "last_reply" },
    } as unknown as FlowNode;
    const edges = [
      edge("cond-1", "cls", { type: "cond_result", value: true }),
      edge("cls", "act-1", { type: "always" }),
    ];
    expect(condicaoQueGoverna([conditionLocal(), classify, SEND], edges, "act-1")).toBeNull();
  });

  it("per_check mode returns null (the edge routes by rule, not by boolean)", () => {
    const edges = [edge("cond-1", "act-1", { type: "cond_result", value: true })];
    expect(condicaoQueGoverna([conditionLocal("cond-1", "per_check"), SEND], edges, "act-1")).toBeNull();
  });

  it("escape (always) of the condition is not a promise of anything: null", () => {
    const edges = [edge("cond-1", "act-1", { type: "always" })];
    expect(condicaoQueGoverna([conditionLocal(), SEND], edges, "act-1")).toBeNull();
  });
});

describe("desvioAntesDoEnvio", () => {
  it("lead continues in the step returns null (sends)", () => {
    expect(desvioAntesDoEnvio(NODES, EDGES, "act-1", lead(STAGE), NOW)).toBeNull();
  });

  it("lead left the stage during the wait: diverts to the Nao branch", () => {
    const desvio = desvioAntesDoEnvio(NODES, EDGES, "act-1", lead(OTHER), NOW);
    expect(desvio).toEqual({ proximo: "fim", esperado: true, agora: false });
  });

  it("lead without any opportunity also diverts (absence does not authorize sending)", () => {
    expect(desvioAntesDoEnvio(NODES, EDGES, "act-1", lead(null), NOW)?.proximo).toBe("fim");
  });

  it("without an edge drawn for the new result, returns to the condition and DOES NOT send", () => {
    const edges = [
      edge("cond-1", "wait-1", { type: "cond_result", value: true }),
      edge("wait-1", "act-1", { type: "always" }),
    ];
    expect(desvioAntesDoEnvio(NODES, edges, "act-1", lead(OTHER), NOW)?.proximo).toBe("cond-1");
  });
});



function enrollment(): EnrollmentRow {
  return {
    id: "enr-1",
    organization_id: "org-1",
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: "contato-1",
    conversation_id: "conv-1",
    current_node_id: "act-1",
    status: "active",
    next_eval_at: NOW.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 2,
    outcome: null,
    cancel_reason: null,
    started_at: NOW.toISOString(),
    completed_at: null,
    updated_at: NOW.toISOString(),
  };
}

function databaseFalse(stage: string | null) {
  const events: Array<Record<string, unknown>> = [];
  const patches: Array<Record<string, unknown>> = [];
  const db: Record<string, unknown> = {
    loadFlowGraph: async () => ({ nodes: NODES, edges: EDGES }) as unknown as FlowGraph,
    loadLeadFacts: async () => ({ lead_stage: stage, tags: [] }),


    loadEnrollmentEvents: async () => [
      {
        node_id: "act-1",
        idempotency_key: "act-1:2:wait_started",
        event_type: "wait_started",
        payload: {},
      },
    ],
    loadLastInboundBody: async () => null,
    loadFlowPointerName: async () => null,
    loadRenderContext: async () => null,
    insertEnrollmentEvent: async (e: Record<string, unknown>) => {
      events.push(e);
      return { inserted: true };
    },
    updateEnrollment: async (i: string, _o: string, p: Record<string, unknown>) => void patches.push(p),
    applyEnrollmentStep: async (i: string, _o: string, p: Record<string, unknown>) => void patches.push(p),
    assertServiceBoundary: async () => {},
    assertAgenda: async () => {},
    retornoQueSeguraOFluxo: async () => null,
  };
  const enqueueJob = vi.fn(async () => {});
  return {
    deps: { db: db as unknown as AdminClient, clock: () => NOW, enqueueJob } as TickDeps,
    eventos: events,
    patches,
    enqueueJob,
  };
}

describe("the engine does not start when the condition is no longer valid", () => {
  it("lead left the stage: no shift queued, event recorded and flow diverted", async () => {
    const { deps, eventos: events, patches, enqueueJob } = databaseFalse(OTHER);

    await avancarEnrollmentAtivo(deps, enrollment());

    expect(enqueueJob).not.toHaveBeenCalled();
    expect(events.some((e) => e.event_type === "condition_revalidated")).toBe(true);
    expect(patches.some((p) => p.current_node_id === "fim")).toBe(true);
  });

  it("lead continues in the stage: shipping continues normally", async () => {
    const { deps, eventos: events, enqueueJob } = databaseFalse(STAGE);

    await avancarEnrollmentAtivo(deps, enrollment());

    expect(enqueueJob).toHaveBeenCalled();
    expect(events.some((e) => e.event_type === "condition_revalidated")).toBe(false);
  });
});

function conditionAbout(check: Record<string, unknown>): FlowNode {
  return {
    id: "cond-1",
    type: "condition",
    label: "c",
    position: { x: 0, y: 0 },
    config: { combinator: "and", checks: [{ id: "r1", label: "r", ...check }] },
  } as unknown as FlowNode;
}

function engineWith(opts: {
  nodes: FlowNode[];
  edges: FlowEdge[];
  steps: number;
  eventosExtras?: Array<Record<string, unknown>>;
  custom_fields?: Record<string, unknown>;
}) {
  const events: Array<Record<string, unknown>> = [];
  const db: Record<string, unknown> = {
    loadFlowGraph: async () => ({ nodes: opts.nodes, edges: opts.edges }) as unknown as FlowGraph,
    loadLeadFacts: async () => ({ lead_stage: STAGE, tags: [], custom_fields: opts.custom_fields }),
    loadEnrollmentEvents: async () => [
      ...(opts.eventosExtras ?? []),
      {
        node_id: "act-1",
        idempotency_key: `act-1:${opts.steps}:wait_started`,
        event_type: "wait_started",
        payload: {},
      },
    ],
    loadLastInboundBody: async () => null,
    loadFlowPointerName: async () => null,
    loadRenderContext: async () => null,
    insertEnrollmentEvent: async (e: Record<string, unknown>) => {
      events.push(e);
      return { inserted: true };
    },
    updateEnrollment: async () => {},
    applyEnrollmentStep: async () => {},
    assertServiceBoundary: async () => {},
    assertAgenda: async () => {},
    retornoQueSeguraOFluxo: async () => null,
  };
  const enqueueJob = vi.fn(async () => {});
  const deps = { db: db as unknown as AdminClient, clock: () => NOW, enqueueJob } as TickDeps;
  return { run: () => avancarEnrollmentAtivo(deps, { ...enrollment(), steps_taken: opts.steps }), eventos: events, enqueueJob };
}

const YES_WAIT_SEND = [
  edge("cond-1", "wait-1", { type: "cond_result", value: true }),
  edge("cond-1", "fim", { type: "cond_result", value: false }),
  edge("wait-1", "act-1", { type: "always" }),
];
const CLASSIFIED_INTERESTED = {
  node_id: "cls",
  idempotency_key: "cls:0:ai_classified",
  event_type: "ai_classified",
  payload: { class: "interessado" },
};

describe("fields that the stream or clock changes do not divert sending", () => {
  it("last_outcome eq interested → wait → send: enqueue", async () => {
    const m = engineWith({
      nodes: [conditionAbout({ field: "last_outcome", op: "eq", value: "interessado" }), WAIT, SEND, END],
      edges: YES_WAIT_SEND,
      steps: 2,
      eventosExtras: [CLASSIFIED_INTERESTED],
    });
    await m.run();
    expect(m.enqueueJob).toHaveBeenCalled();
    expect(m.eventos.some((e) => e.event_type === "condition_revalidated")).toBe(false);
  });

  it("last_outcome eq interested → direct shipping, no waiting: queue", async () => {
    const m = engineWith({
      nodes: [conditionAbout({ field: "last_outcome", op: "eq", value: "interessado" }), SEND, END],
      edges: [
        edge("cond-1", "act-1", { type: "cond_result", value: true }),
        edge("cond-1", "fim", { type: "cond_result", value: false }),
      ],
      steps: 2,
      eventosExtras: [CLASSIFIED_INTERESTED],
    });
    await m.run();
    expect(m.enqueueJob).toHaveBeenCalled();
    expect(m.eventos.some((e) => e.event_type === "condition_revalidated")).toBe(false);
  });

  it("steps_taken lte 1 → wait → send with steps=3: queue", async () => {
    const m = engineWith({
      nodes: [conditionAbout({ field: "steps_taken", op: "lte", value: 1 }), WAIT, SEND, END],
      edges: YES_WAIT_SEND,
      steps: 3,
    });
    await m.run();
    expect(m.enqueueJob).toHaveBeenCalled();
    expect(m.eventos.some((e) => e.event_type === "condition_revalidated")).toBe(false);
  });

  it("lead_date missing_for 3 → wait that crosses threshold → send: enqueue", async () => {

    const m = engineWith({
      nodes: [conditionAbout({ field: "lead_date", op: "falta_para", value: 3, key: "fim_teste" }), WAIT, SEND, END],
      edges: YES_WAIT_SEND,
      steps: 2,
      custom_fields: { fim_teste: "2026-10-17" },
    });
    await m.run();
    expect(m.enqueueJob).toHaveBeenCalled();
    expect(m.eventos.some((e) => e.event_type === "condition_revalidated")).toBe(false);
  });
});
