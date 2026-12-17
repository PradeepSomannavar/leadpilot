import { describe, expect, it, vi } from "vitest";

import { StaleServiceBoundaryError } from "../customer-service/fronteira";
import { advanceActiveEnrollment, type AdminClient, type TickDeps } from "./engine";
import type { FlowGraph } from "./graph-schema";
import type { EnrollmentEventRef, EnrollmentRow } from "./node-handlers";

const NOW = new Date("2026-10-10T18:01:00.000Z");
const TRIGGER = "2026-10-10T18:00:01.959Z";

const GRAPH = {
  nodes: [
    { id: "trigger-1", type: "trigger", config: { kind: "manual" } },
    {
      id: "wait-3",
      type: "wait",
      config: { mode: "fixed", duration_ms: 86_400_000, immune_to_reply: true },
    },
    { id: "action-4", type: "action", config: { mode: "text", body: "retome o contato" } },
    { id: "end-5", type: "end", config: { outcome: "exhausted" } },
  ],
  edges: [
    { id: "e1", source: "trigger-1", target: "wait-3", priority: 0, condition: { type: "always" } },
    { id: "e2", source: "wait-3", target: "action-4", priority: 0, condition: { type: "always" } },
    { id: "e3", source: "action-4", target: "end-5", priority: 0, condition: { type: "always" } },
  ],
} as unknown as FlowGraph;

function enrollmentDormant(): EnrollmentRow {
  return {
    id: "enr-dormente-1",
    organization_id: "org-1",
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: "contact-1",
    conversation_id: "conv-1",
    current_node_id: "wait-3",
    status: "dormente",
    next_eval_at: TRIGGER,
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 3,
    outcome: null,
    cancel_reason: null,
    started_at: "2026-10-09T17:57:03.000Z",
    completed_at: null,
    updated_at: NOW.toISOString(),
  };
}


function enrollmentActive(): EnrollmentRow {
  return { ...enrollmentDormant(), id: "enr-ativa-1", status: "active" };
}

const EVENTS: EnrollmentEventRef[] = [
  {
    node_id: "wait-3",
    idempotency_key: "wait-3:2",
    event_type: "wait_started",
    payload: { wake_status: "dormente", next_eval_at: TRIGGER },
  },
];

function buildDb(options: { fronteiraVencida: boolean; agendaVencida?: boolean }) {
  const patches: Array<Record<string, unknown>> = [];
  const notices: Array<Record<string, unknown>> = [];
  const calendarCall: string[] = [];

  const db = {
    assertAgenda: vi.fn(async (enrollment: EnrollmentRow) => {
      calendarCall.push(enrollment.id);
      if (options.agendaVencida) throw new StaleServiceBoundaryError();
      if (enrollment.status !== "active" && enrollment.status !== "waiting_reply") {
        throw new StaleServiceBoundaryError();
      }
    }),
    assertServiceBoundary: vi.fn(async () => {
      if (options.fronteiraVencida) throw new StaleServiceBoundaryError();
    }),
    loadFlowGraph: vi.fn(async () => GRAPH),
    loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
    loadEnrollmentEvents: vi.fn(async () => EVENTS),
    loadFlowPointerName: vi.fn(async () => "Fluxo de retorno"),
    insertEnrollmentEvent: vi.fn(async () => ({ inserted: true })),
    updateEnrollment: vi.fn(async (_id: string, _org: string, patch: Record<string, unknown>) => {
      patches.push(patch);
    }),
    insertDeadInboxItem: vi.fn(async (item: Record<string, unknown>) => {
      notices.push(item);
    }),
  } as unknown as AdminClient;

  return { db, patches, avisos: notices, agendaChamada: calendarCall };
}

describe("dormant dispatch — calendar guard does not cancel", () => {
  it("valid boundary advances without cancellation or warning", async () => {
    const { db, patches, avisos: noticesLocal, agendaChamada: calendarCallLocal } = buildDb({ fronteiraVencida: false });

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, enrollmentDormant());


    expect(calendarCallLocal).toEqual([]);
    expect(patches.some((p) => p.status === "cancelled")).toBe(false);
    expect(noticesLocal).toEqual([]);
    expect(patches.some((p) => p.current_node_id === "action-4" && p.status === "active")).toBe(true);
  });

  it("expired boundary still cancels with warning", async () => {
    const { db, patches, avisos: noticesLocal2 } = buildDb({ fronteiraVencida: true });

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, enrollmentDormant());

    expect(
      patches.some(
        (p) => p.status === "cancelled" && p.cancel_reason === "Conversation closed or replaced",
      ),
    ).toBe(true);
    expect(noticesLocal2.some((a) => a.title === "A scheduled follow-up couldn't be sent")).toBe(true);
  });
});

describe("cancellation reason identifies rejecting guard", () => {
  it("expired service boundary explains service and warns about long wait", async () => {
    const { db, patches, avisos: noticesLocal3 } = buildDb({ fronteiraVencida: true });

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, enrollmentDormant());

    const cancellation = patches.find((p) => p.status === "cancelled");
    expect(cancellation?.cancel_reason).toBe("Conversation closed or replaced");
    expect(noticesLocal3.some((a) => a.title === "A scheduled follow-up couldn't be sent")).toBe(true);
  });

  it("⭐ expired calendar boundary names calendar, never service", async () => {
    const { db, patches, avisos: noticesLocal4 } = buildDb({ fronteiraVencida: false, agendaVencida: true });

    const deps: TickDeps = { db, clock: () => NOW, enqueueJob: async () => {} };
    await advanceActiveEnrollment(deps, enrollmentActive());

    const cancellationLocal = patches.find((p) => p.status === "cancelled");
    expect(cancellationLocal?.cancel_reason).toBe("Follow-up schedule expired");


    expect(cancellationLocal?.cancel_reason).not.toBe("Conversation closed or replaced");


    expect(noticesLocal4).toEqual([]);
  });
});
