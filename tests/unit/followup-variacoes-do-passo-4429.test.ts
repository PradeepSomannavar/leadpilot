import { describe, expect, it, vi } from "vitest";

import type { FlowGraph } from "@/lib/followup/graph-schema";
import { advanceActiveEnrollment, type AdminClient, type TickDeps } from "@/lib/followup/engine";
import type { EnrollmentEventRef, EnrollmentRow } from "@/lib/followup/node-handlers";

const NOW = new Date("2026-11-11T13:00:00.000Z");
const ORG = "org-1";

vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));

const BODY = "Oi {{primeiro_nome}}, separamos uma condição especial para você.";
const VARIATIONS = [
  "{{primeiro_nome}}, separei uma condição especial e queria te contar.",
  "Falei com o time e reservei uma condição especial para você, {{primeiro_nome}}.",
];

function graph(config: Record<string, unknown>): FlowGraph {
  return {
    nodes: [{ id: "action-1", type: "action", config }],
    edges: [],
  } as unknown as FlowGraph;
}

function enrollment(contactId: string): EnrollmentRow {
  return {
    id: `enr-${contactId}`,
    organization_id: ORG,
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: contactId,
    conversation_id: null,
    current_node_id: "action-1",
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
  };
}


function events(sends: number): EnrollmentEventRef[] {
  return Array.from({ length: sends }, (_, i) => ({
    node_id: "action-0",
    idempotency_key: `action-0:${i}`,
    event_type: "action_sent",
    payload: { outcome: "sent" },
  }));
}

const CONTEXT = {
  contact: { name: "Ana Souza" },
  lead: { custom_fields: {} },
};


async function textDoStep(
  config: Record<string, unknown>,
  sends: number,
  contactId = "contact-1",
): Promise<string> {
  const payloads: Array<Record<string, unknown>> = [];
  const db = {
    loadFlowGraph: vi.fn(async () => graph(config)),
    loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
    loadRenderContext: vi.fn(async () => CONTEXT),
    loadEnrollmentEvents: vi.fn(async () => events(sends)),
    loadLastInboundBody: vi.fn(async () => null),
    loadFlowPointerName: vi.fn(async () => null),
    insertEnrollmentEvent: vi.fn(async () => ({ inserted: true })),
    updateEnrollment: vi.fn(async () => {}),
  } as unknown as AdminClient;
  const deps: TickDeps = {
    db,
    clock: () => NOW,
    enqueueJob: async (job) => {
      payloads.push(job.payload as unknown as Record<string, unknown>);
    },
  };
  await advanceActiveEnrollment(deps, enrollment(contactId));
  expect(payloads).toHaveLength(1);
  const body = payloads[0]!.fixed_body;
  expect(typeof body).toBe("string");
  return body as string;
}

describe("#4429 — variations on the follow-up message step", () => {
  const step = { mode: "text", body: BODY, variacoes: VARIATIONS };

  it("⭐ SECOND submissions of the same step do not repeat the same wording", async () => {
    const first = await textDoStep(step, 0);
    const second = await textDoStep(step, 1);
    const third = await textDoStep(step, 2);

    expect(second).not.toBe(first);
    expect(third).not.toBe(second);
    expect(third).not.toBe(first);
  });

  it("⭐ the rotation goes through ALL newsrooms — it is not an alternation of two", async () => {
    const seen = new Set<string>();
    for (let sends = 0; sends < 6; sends++) seen.add(await textDoStep(step, sends));

    expect(seen.size).toBe(3);
  });

  it("the essays are RENDERED: `{{primeiro_nome}}` becomes the name in all", async () => {
    for (let sends = 0; sends < 3; sends++) {
      const text = await textDoStep(step, sends);
      expect(text).toContain("Ana");
      expect(text).not.toContain("{{");
    }
  });

  it("⭐ the same state returns the SAME wording — retrying a job does not change the sentence", async () => {
    for (let sends = 0; sends < 3; sends++) {
      expect(await textDoStep(step, sends)).toBe(await textDoStep(step, sends));
    }
  });

  it("⭐ BACKWARDS COMPATIBLE: single text step looks exactly like today", async () => {
    expect(await textDoStep({ mode: "text", body: BODY }, 0)).toBe(
      "Oi Ana, separamos uma condição especial para você.",
    );


    expect(await textDoStep({ mode: "text", body: BODY }, 5)).toBe(
      "Oi Ana, separamos uma condição especial para você.",
    );
  });

  it("Different contacts do not all start in the same essay", async () => {
    const firstLocal = new Set<string>();
    for (let i = 0; i < 9; i++) firstLocal.add(await textDoStep(step, 0, `contact-${i}`));

    expect(firstLocal.size).toBeGreaterThan(1);
  });
});
