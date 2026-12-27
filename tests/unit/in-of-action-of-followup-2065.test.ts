import { describe, expect, it } from "vitest";

import {
  runFollowupTick,
  type AdminClient,
  type TickDeps,
  type FollowupJobRequest,
} from "@/lib/followup/engine";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";
import { flowGraphSchema } from "@/lib/followup/graph-schema";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const STAGE = "33333333-3333-4333-8333-333333333333";

function enrollment(currentNodeId: string, extra: Partial<EnrollmentRow> = {}): EnrollmentRow {
  return {
    id: "e1",
    organization_id: ORG,
    pointer_id: "p1",
    version_id: "v1",
    contact_id: CONTACT,
    conversation_id: null,
    current_node_id: currentNodeId,
    status: "active",
    next_eval_at: new Date().toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 3,
    last_error: null,
    steps_taken: 0,
    outcome: null,
    cancel_reason: null,
    started_at: new Date().toISOString(),
    completed_at: null,
    updated_at: new Date().toISOString(),
    ...extra,
  };
}


function scenario(graph: unknown, queue: EnrollmentRow[]) {
  const events: Array<{ event_type: string; node_id: string; payload: Record<string, unknown> }> = [];
  const patches: Array<Record<string, unknown>> = [];
  const jobs: FollowupJobRequest[] = [];
  const calls: { mover?: unknown[]; editar?: unknown[] } = {};

  const db: AdminClient = {
    async claimDueEnrollments() {
      return queue.splice(0, queue.length);
    },
    async loadFlowGraph() {


      return flowGraphSchema.parse(graph);
    },
    async loadLeadFacts() {
      return { lead_stage: "etapa-a", tags: ["existe"], contact_name: "Client", custom_fields: {} };
    },
    async loadEnrollmentEvents() {
      return [];
    },
    async insertEnrollmentEvent(event) {
      events.push({ event_type: event.event_type, node_id: event.node_id, payload: event.payload });
      return { inserted: true };
    },
    async updateEnrollment(id, org, patch) {
      patches.push(patch as Record<string, unknown>);
    },
    async moverLeadNoFunil(item) {
      calls.mover = [item];
    },
    async editarTagDoLead(item) {
      calls.editar = [item];
    },

    async loadLastInboundBody() {
      return null;
    },
    async loadFlowPointerName() {
      return null;
    },
    async insertDeadInboxItem() {},
    async persistirRespostaFollowup() {},
  };

  const deps: TickDeps = {
    db,
    clock: () => new Date("2026-10-03T12:00:00.000Z"),
    enqueueJob: async (job) => {
      jobs.push(job);
    },
  };

  return { deps, eventos: events, patches, jobs, chamadas: calls, fila: queue };
}

function graph(...inValue: Array<{ id: string; type: string; config: unknown }>): unknown {
  return {
    nodes: inValue.map((n, i) => ({
      ...n,
      label: `nó ${n.id}`,
      position: { x: 100 * i, y: 0 },
    })),
    edges: inValue.slice(0, -1).map((n, i) => ({
      id: `e-${n.id}-${inValue[i + 1]!.id}`,
      source: n.id,
      target: inValue[i + 1]!.id,
      condition: { type: "always" },
    })),
  };
}

const IN_TRIGGER = { id: "n1", type: "trigger", config: {} };
const IN_END = { id: "fim", type: "end", config: { outcome: "converted" } };

describe("move lead node in funnel (#2065)", () => {
  it("parses, advances and calls writing the stage of the house — today the slice is refused", async () => {
    const c = scenario(
      graph(IN_TRIGGER, { id: "n2", type: "move_lead", config: { stage_id: STAGE } }, IN_END),
      [enrollment("n2")],
    );

    const summary = await runFollowupTick(c.deps);

    expect(summary.failed).toBe(0);
    expect(c.chamadas.mover).toHaveLength(1);
    expect(c.chamadas.mover?.[0]).toMatchObject({
      organization_id: ORG,
      contact_id: CONTACT,
      enrollment_id: "e1",
      config: { stage_id: STAGE },
    });

    expect(c.eventos).toEqual([
      { event_type: "node_advanced", node_id: "n2", payload: { next_node_id: "fim" } },
    ]);
    expect(c.patches[0]).toMatchObject({ current_node_id: "fim", steps_taken: 1, status: "active" });
    expect(summary.advanced).toBe(1);
  });
});

describe("node edit lead — tag (#2065)", () => {
  it("parses, advances and calls the writing a house tag — today the slice is refused", async () => {
    const c = scenario(
      graph(IN_TRIGGER, { id: "n2", type: "edit_lead_tag", config: { tags: ["vip"] } }, IN_END),
      [enrollment("n2")],
    );

    const summary = await runFollowupTick(c.deps);

    expect(summary.failed).toBe(0);
    expect(c.chamadas.editar).toHaveLength(1);
    expect(c.chamadas.editar?.[0]).toMatchObject({
      organization_id: ORG,
      contact_id: CONTACT,
      enrollment_id: "e1",
      config: { tags: ["vip"] },
    });
    expect(c.eventos[0]?.event_type).toBe("node_advanced");
    expect(c.patches[0]).toMatchObject({ current_node_id: "fim", steps_taken: 1 });
    expect(summary.advanced).toBe(1);
  });
});

describe("control: flow that only sends messages remains identical", () => {
  it("trigger advances and the action enqueues ONE turn send_message with turn_enqueued event", async () => {
    const c = scenario(
      graph(IN_TRIGGER, { id: "n2", type: "action", config: { mode: "text", body: "Olá!" } }, IN_END),
      [enrollment("n1")],
    );

    const first = await runFollowupTick(c.deps);
    expect(first).toMatchObject({ claimed: 1, advanced: 1, scheduled: 0, failed: 0 });
    expect(c.patches[0]).toMatchObject({ current_node_id: "n2", status: "active" });
    expect(c.jobs).toHaveLength(0);


    c.fila.push(enrollment("n2", { steps_taken: 1 }));
    const second = await runFollowupTick(c.deps);

    expect(second.scheduled).toBe(1);
    expect(c.jobs).toHaveLength(1);
    expect(c.jobs[0]?.payload.purpose).toBe("send_message");
    expect(c.jobs[0]?.payload.fixed_body).toBe("Olá!");
    expect(c.eventos.map((e) => e.event_type)).toEqual(["node_advanced", "turn_enqueued"]);
    expect(c.eventos[1]).toMatchObject({ node_id: "n2", payload: { purpose: "send_message" } });
    expect(c.chamadas.mover).toBeUndefined();
    expect(c.chamadas.editar).toBeUndefined();
  });
});

describe("fixed text step media arrives at turn (#2734)", () => {
  it("action/text node with media_url enqueues turn with fixed_media_url; Without it, the key won't even appear", async () => {
    const URL_OF_MEDIA = "https://cdn.exemplo.com/oferta.png";
    const withMedia = scenario(
      graph(IN_TRIGGER, { id: "n2", type: "action", config: { mode: "text", body: "Olha a oferta", media_url: URL_OF_MEDIA } }, IN_END),
      [enrollment("n2", { steps_taken: 1 })],
    );
    await runFollowupTick(withMedia.deps);
    expect(withMedia.jobs).toHaveLength(1);
    expect(withMedia.jobs[0]?.payload).toMatchObject({ fixed_body: "Olha a oferta", fixed_media_url: URL_OF_MEDIA });

    const withoutMedia = scenario(
      graph(IN_TRIGGER, { id: "n2", type: "action", config: { mode: "text", body: "Olá!" } }, IN_END),
      [enrollment("n2", { steps_taken: 1 })],
    );
    await runFollowupTick(withoutMedia.deps);
    expect(withoutMedia.jobs[0]?.payload).not.toHaveProperty("fixed_media_url");
  });
});

describe("control: node of unknown type does not break the flow", () => {
  it("falls into the behavior already measured: failed with backoff, without crash and without dead", async () => {
    const c = scenario(
      graph(IN_TRIGGER, { id: "n2", type: "campaign", config: {} }, IN_END),
      [enrollment("n2")],
    );

    const summary = await runFollowupTick(c.deps);

    expect(summary).toMatchObject({ claimed: 1, failed: 1, dead: 0, advanced: 0 });
    expect(c.patches[0]).toMatchObject({ attempts: 1 });
    expect(String(c.patches[0]?.last_error ?? "").length).toBeGreaterThan(0);
    expect(c.chamadas.mover).toBeUndefined();
    expect(c.chamadas.editar).toBeUndefined();
  });
});
