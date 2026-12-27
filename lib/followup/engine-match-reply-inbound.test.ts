import { describe, expect, it, vi } from "vitest";

import { advanceActiveEnrollment, type AdminClient, type TickDeps } from "./engine";
import type { EnrollmentEventRef, EnrollmentRow } from "./node-handlers";
import type { FlowGraph } from "./graph-schema";

const NOW = new Date("2026-09-20T17:03:00.000Z");
const PARK = "2026-09-20T17:02:31.053Z";
const WAKE_AT = "2026-09-20T17:02:48.380Z";
const REPLY_AT = "2026-09-20T17:02:45.000Z";

const GRAPH = {
  nodes: [
    {
      id: "match_reply-1",
      type: "match_reply",
      config: {
        branches: [
          { id: "br_sim", op: "eq", label: "1", pattern: "1" },
          { id: "br_1", op: "eq", label: "2", pattern: "2" },
        ],
        grace_timeout_ms: 7_200_000,
      },
    },
    { id: "action-6", type: "action", config: { mode: "text", body: "menu" } },
    { id: "action-7", type: "action", config: { mode: "text", body: "agendar" } },
  ],
  edges: [
    { id: "e-sim", source: "match_reply-1", target: "action-7", priority: 0, condition: { type: "branch", branch_id: "br_sim" } },
    { id: "e-always", source: "match_reply-1", target: "action-6", priority: 0, condition: { type: "always" } },
  ],
} as unknown as FlowGraph;

function enrollment(): EnrollmentRow {
  return {
    id: "enr-1",
    organization_id: "org-1",
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: "contact-1",
    conversation_id: null,
    current_node_id: "match_reply-1",
    status: "active",
    next_eval_at: WAKE_AT,
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 3,
    outcome: null,
    cancel_reason: null,
    started_at: PARK,
    completed_at: null,
    updated_at: NOW.toISOString(),
  };
}

const EVENTS: EnrollmentEventRef[] = [
  {
    node_id: "match_reply-1",
    idempotency_key: "match_reply-1:3",
    event_type: "wait_started",
    payload: { wake_status: "waiting_reply", next_eval_at: "2026-09-20T19:02:31.053Z" },
  },
  {
    node_id: "match_reply-1",
    idempotency_key: "match_reply-1:3:wake",
    event_type: "inbound_woke",
    payload: {},
  },
];

describe("match_reply — lead reply after wait_started on same key", () => {
  it("advances branch 1 despite misaligned steps_taken and later updated_at", async () => {
    const steps: Array<Record<string, unknown>> = [];
    const keys = new Set(EVENTS.map((e) => e.idempotency_key).filter((k): k is string => !!k));
    const inboundByFloor: string[] = [];

    const db = {
      loadFlowGraph: vi.fn(async () => GRAPH),
      loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
      loadEnrollmentEvents: vi.fn(async () => EVENTS),
      loadLastInboundBody: vi.fn(async (_org: string, _c: string, _conv: string | null, notBeforeOf?: string | null) => {
        inboundByFloor.push(notBeforeOf ?? "");
        if (!notBeforeOf || REPLY_AT >= notBeforeOf) return "1";
        return null;
      }),
      loadFlowPointerName: vi.fn(async () => null),
      insertEnrollmentEvent: vi.fn(async (event: { idempotency_key: string }) => {
        if (keys.has(event.idempotency_key)) return { inserted: false };
        keys.add(event.idempotency_key);
        return { inserted: true };
      }),
      updateEnrollment: vi.fn(async (_id: string, _org: string, patch: Record<string, unknown>) => {
        steps.push(patch);
      }),
    } as unknown as AdminClient;

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, enrollment());

    expect(inboundByFloor[0]).toBe(PARK);
    expect(steps.some((p) => p.current_node_id === "action-7")).toBe(true);
    expect(steps.some((p) => p.current_node_id === "action-6")).toBe(false);
  });

  it("newly parked waits with textless inbound_woke trigger neither ALWAYS nor no_reply", async () => {
    const stepsLocal: Array<Record<string, unknown>> = [];
    const keysLocal = new Set(["match_reply-1:6", "match_reply-1:6:wake"]);
    const events: EnrollmentEventRef[] = [
      {
        node_id: "match_reply-1",
        idempotency_key: "match_reply-1:6",
        event_type: "wait_started",
        payload: { wake_status: "waiting_reply", next_eval_at: "2026-09-20T21:35:47.000Z" },
      },
      {
        node_id: "match_reply-1",
        idempotency_key: "match_reply-1:6:wake",
        event_type: "inbound_woke",
        payload: {},
      },
    ];

    const db = {
      loadFlowGraph: vi.fn(async () => GRAPH),
      loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
      loadEnrollmentEvents: vi.fn(async () => events),
      loadLastInboundBody: vi.fn(async () => null),
      loadFlowPointerName: vi.fn(async () => null),
      insertEnrollmentEvent: vi.fn(async (event: { idempotency_key: string }) => {
        if (keysLocal.has(event.idempotency_key)) return { inserted: false };
        keysLocal.add(event.idempotency_key);
        return { inserted: true };
      }),
      updateEnrollment: vi.fn(async (_id: string, _org: string, patch: Record<string, unknown>) => {
        stepsLocal.push(patch);
      }),
    } as unknown as AdminClient;

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, { ...enrollment(), steps_taken: 6, next_eval_at: NOW.toISOString() });

    expect(stepsLocal.some((p) => p.current_node_id === "action-6")).toBe(false);
    expect(stepsLocal.some((p) => p.current_node_id === "action-7")).toBe(false);
    expect(stepsLocal.some((p) => p.status === "waiting_reply")).toBe(true);
  });

  it("occupancy without inbound or timeout never becomes no_reply", async () => {
    const stepsLocal2: Array<Record<string, unknown>> = [];
    const keysLocal2 = new Set(["match_reply-1:3"]);
    const eventsLocal: EnrollmentEventRef[] = [
      {
        node_id: "match_reply-1",
        idempotency_key: "match_reply-1:3",
        event_type: "wait_started",
        payload: { wake_status: "waiting_reply", next_eval_at: "2026-09-20T21:35:47.000Z" },
      },
    ];

    const db = {
      loadFlowGraph: vi.fn(async () => GRAPH),
      loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
      loadEnrollmentEvents: vi.fn(async () => eventsLocal),
      loadLastInboundBody: vi.fn(async () => null),
      loadFlowPointerName: vi.fn(async () => null),
      insertEnrollmentEvent: vi.fn(async (event: { idempotency_key: string }) => {
        if (keysLocal2.has(event.idempotency_key)) return { inserted: false };
        keysLocal2.add(event.idempotency_key);
        return { inserted: true };
      }),
      updateEnrollment: vi.fn(async (_id: string, _org: string, patch: Record<string, unknown>) => {
        stepsLocal2.push(patch);
      }),
    } as unknown as AdminClient;

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, { ...enrollment(), steps_taken: 8 });

    expect(stepsLocal2.some((p) => p.current_node_id === "action-6")).toBe(false);
    expect(stepsLocal2.some((p) => p.status === "waiting_reply")).toBe(true);
  });
});
