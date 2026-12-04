import { describe, it, expect, vi } from "vitest";

import {
  processNode,
  ultimoDesfechoDe,
  type EnrollmentEventRef,
  type EnrollmentRow,
  type LeadFacts,
} from "../../lib/followup/node-handlers";
import { avancarEnrollmentAtivo, type AdminClient, type TickDeps } from "../../lib/followup/engine";
import type { FlowEdge, FlowGraph, FlowNode } from "../../lib/followup/graph-schema";

const NOW = new Date("2026-09-17T12:00:00.000Z");
const clock = () => NOW;

function enrollment(overrides: Partial<EnrollmentRow> = {}): EnrollmentRow {
  return {
    id: "enr-1",
    organization_id: "org-1",
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: "contact-1",
    conversation_id: null,
    current_node_id: "cond-1",
    status: "active",
    next_eval_at: NOW.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 4,
    outcome: null,
    cancel_reason: null,
    started_at: NOW.toISOString(),
    completed_at: null,
    updated_at: NOW.toISOString(),
    ...overrides,
  };
}

function lead(overrides: Partial<LeadFacts> = {}): LeadFacts {
  return { lead_stage: null, tags: [], steps_taken: 4, last_outcome: null, ...overrides };
}

let seq = 0;
function event(event_type: string, payload: Record<string, unknown> = {}): EnrollmentEventRef {
  seq += 1;
  return { node_id: "class-1", idempotency_key: `idem-${seq}`, event_type, payload };
}

function condition(
  checks: Array<{ id?: string; field: string; op: string; value: string | number }>,
  combinator: "and" | "or" = "and",
): FlowNode {
  return {
    id: "cond-1",
    type: "condition",
    config: { checks, combinator },
  } as unknown as FlowNode;
}

function edge(overrides: Partial<FlowEdge> & Pick<FlowEdge, "source" | "target" | "condition">): FlowEdge {
  return { id: `${overrides.source}->${overrides.target}`, priority: 0, ...overrides };
}

const EDGES: FlowEdge[] = [
  edge({ source: "cond-1", target: "sim", condition: { type: "cond_result", value: true } }),
  edge({ source: "cond-1", target: "nao", condition: { type: "cond_result", value: false } }),
];


function routeIn(node: FlowNode, facts: LeadFacts, edges: FlowEdge[] = EDGES): string | null {
  const result = processNode({
    node,
    edges,
    enrollment: enrollment(),
    lead: facts,
    clock,
    waitElapsed: false,
    wokeEarly: false,
    lastInboundBody: null,
    actionEnqueued: false,
    actionRecheckCount: 0,
    actionCompleted: false,
    smartWaits: [],
    planEnqueued: false,
    planRecheckCount: 0,
    repeatTaken: [],
    repeatTotal: [],
    proximo: null,
  } as unknown as Parameters<typeof processNode>[0]);
  const decision = result as { kind: string; next_node_id?: string };
  return decision.kind === "advance" ? (decision.next_node_id ?? null) : null;
}

const NOT_WAS_HOT = condition([{ field: "last_outcome", op: "neq", value: "quente" }]);

describe("lastOutcomeOf — the outcome of the previous step is read from the events", () => {
  it("without any classification the outcome is null, not 'not X'", () => {
    expect(ultimoDesfechoDe([])).toBeNull();
    expect(ultimoDesfechoDe([event("wait_elapsed"), event("turn_enqueued", { job_id: "j1" })])).toBeNull();
  });

  it("The MOST RECENT ai_classified class is valid, not the first one in the registration", () => {
    const events = [
      event("ai_classified", { class: "frio" }),
      event("turn_enqueued", { job_id: "j2" }),
      event("ai_classified", { class: "quente" }),
    ];
    expect(ultimoDesfechoDe(events)).toBe("quente");
  });

  it("classless classification on payload does not erase the previous outcome", () => {
    const events = [event("ai_classified", { class: "quente" }), event("ai_classified", {})];
    expect(ultimoDesfechoDe(events)).toBe("quente");
  });

  it("leaving for 'no response' with the grace period expired is ALSO an outcome — the engine records the class in advance", () => {
    const events = [
      event("ai_classified", { class: "frio" }),
      event("classify_enqueued", { purpose: "classify" }),
      event("node_advanced", { next_node_id: "k1", class: "no_reply" }),
    ];
    expect(ultimoDesfechoDe(events)).toBe("no_reply");
  });

  it("common advance (no class) does not erase the outcome", () => {
    const events = [event("ai_classified", { class: "quente" }), event("node_advanced", { next_node_id: "w1" })];
    expect(ultimoDesfechoDe(events)).toBe("quente");
  });
});

describe("condition by outcome of the previous step — negative is not decorative (#527)", () => {
  it("outcome different from the value: follows the negative side (true)", () => {
    expect(routeIn(NOT_WAS_HOT, lead({ last_outcome: "frio" }))).toBe("sim");
  });

  it("outcome equal to the value: negates the negation and falls into the false branch", () => {
    expect(routeIn(NOT_WAS_HOT, lead({ last_outcome: "quente" }))).toBe("nao");
  });

  it("lead WITHOUT classification does not satisfy 'it wasn't X' — before it satisfied and EVERY lead passed", () => {
    expect(routeIn(NOT_WAS_HOT, lead({ last_outcome: null }))).toBe("nao");
  });

  it("the same goes for the null lead_stage field, which is a legitimate flow condition", () => {
    const withoutStage = condition([{ field: "lead_stage", op: "neq", value: "cliente" }]);
    expect(routeIn(withoutStage, lead({ lead_stage: null }))).toBe("nao");
    expect(routeIn(withoutStage, lead({ lead_stage: "lead" }))).toBe("sim");
    expect(routeIn(withoutStage, lead({ lead_stage: "cliente" }))).toBe("nao");
  });

  it("combiner `and` with two checks: only those who were classified outside the value pass", () => {
    const inValue = condition([
      { field: "last_outcome", op: "neq", value: "quente" },
      { field: "tag", op: "contains", value: "interessado" },
    ]);
    expect(routeIn(inValue, lead({ last_outcome: null, tags: ["interessado"] }))).toBe("nao");
    expect(routeIn(inValue, lead({ last_outcome: "frio", tags: [] }))).toBe("nao");
    expect(routeIn(inValue, lead({ last_outcome: "frio", tags: ["interessado"] }))).toBe("sim");
  });

  it("the statement continues to deny the absence of data (nothing has changed here)", () => {
    const wasHot = condition([{ field: "last_outcome", op: "eq", value: "quente" }]);
    expect(routeIn(wasHot, lead({ last_outcome: null }))).toBe("nao");
    expect(routeIn(wasHot, lead({ last_outcome: "quente" }))).toBe("sim");
  });
});

describe("engine: the previous step feeds the outcome read in the next tick (#527)", () => {
  const GRAPH = {
    nodes: [
      { id: "cond-1", type: "condition", config: { checks: [{ field: "last_outcome", op: "neq", value: "quente" }], combinator: "and" } },
      { id: "sim", type: "end", config: { outcome: "converted" } },
      { id: "nao", type: "end", config: { outcome: "exhausted" } },
    ],
    edges: EDGES,
  } as unknown as FlowGraph;


  function databaseFalse(events: EnrollmentEventRef[]) {
    const steps: Array<Record<string, unknown>> = [];
    const record = (patch: Record<string, unknown>) => steps.push(patch);
    const base = {
      loadFlowGraph: vi.fn(async () => GRAPH),
      loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
      loadEnrollmentEvents: vi.fn(async () => events),
      loadLastInboundBody: vi.fn(async () => null),
      loadFlowPointerName: vi.fn(async () => null),
      insertEnrollmentEvent: vi.fn(async () => ({ inserted: true })),
      updateEnrollment: vi.fn(async (id: string, org: string, patch: Record<string, unknown>) => record(patch)),
      applyEnrollmentStep: vi.fn(async (id: string, org: string, patch: Record<string, unknown>) => record(patch)),
    } as Record<string, unknown>;
    const db = new Proxy(base, {
      get: (target, key) => target[key as string] ?? (async () => null),
    }) as unknown as AdminClient;
    return { db, passos: steps };
  }

  async function runTick(events: EnrollmentEventRef[]) {
    const { db, passos: steps } = databaseFalse(events);
    const deps: TickDeps = { db, clock, enqueueJob: async () => {} };
    await avancarEnrollmentAtivo(deps, enrollment());
    const destination = steps.map((p) => p.current_node_id).filter((n): n is string => typeof n === "string");
    return { destino: destination, eventosLidos: (db.loadEnrollmentEvents as unknown as { mock: { calls: unknown[] } }).mock.calls.length };
  }

  it("with previous step classified 'hot', 'wasn't hot' leads to false branch", async () => {
    const { destino: destination } = await runTick([event("ai_classified", { class: "quente", node_id: "class-1" })]);
    expect(destination).toContain("nao");
    expect(destination).not.toContain("sim");
  });

  it("with the previous step classified 'cold', 'not hot' leads to the true branch", async () => {
    const { destino: destination } = await runTick([event("ai_classified", { class: "frio", node_id: "class-1" })]);
    expect(destination).toContain("sim");
    expect(destination).not.toContain("nao");
  });

  it("lead without any ai_classified does not pass negative (absence is not proof)", async () => {
    const { destino: destination, eventosLidos: eventsRead } = await runTick([event("wait_elapsed")]);
    expect(eventsRead).toBeGreaterThan(0);
    expect(destination).toContain("nao");
  });
});
