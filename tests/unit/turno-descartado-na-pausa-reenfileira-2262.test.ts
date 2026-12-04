import { describe, expect, it } from "vitest";

import {
  runFollowupTick,
  type AdminClient,
  type FollowupJobRequest,
  type TickDeps,
} from "@/lib/followup/engine";
import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { rechecksOciososDaAcao, type EnrollmentEventRef, type EnrollmentRow } from "@/lib/followup/node-handlers";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";


function enrollmentRetomado(): EnrollmentRow {
  return {
    id: "e1",
    organization_id: ORG,
    pointer_id: "p1",
    version_id: "v1",
    contact_id: CONTACT,
    conversation_id: null,
    current_node_id: "a1",
    status: "active",
    next_eval_at: new Date().toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 3,
    last_error: null,

    steps_taken: 2,
    outcome: null,
    cancel_reason: null,
    started_at: new Date().toISOString(),
    completed_at: null,
    updated_at: new Date().toISOString(),
  };
}

const GRAPH = flowGraphSchema.parse({
  nodes: [
    { id: "n1", type: "trigger", label: "gatilho", position: { x: 0, y: 0 }, config: {} },
    {
      id: "a1",
      type: "action",
      label: "envio",
      position: { x: 120, y: 0 },
      config: { mode: "text", body: "Olá!" },
    },
    {
      id: "fim",
      type: "end",
      label: "fim",
      position: { x: 240, y: 0 },
      config: { outcome: "converted" },
    },
  ],
  edges: [
    { id: "e1", source: "n1", target: "a1", condition: { type: "always" } },
    { id: "e2", source: "a1", target: "fim", condition: { type: "always" } },
  ],
});


const SHIFT_QUEUED: EnrollmentEventRef = {
  node_id: "a1",
  idempotency_key: "a1:1",
  event_type: "turn_enqueued",
  payload: { purpose: "send_message" },
};


const SHIFT_DISCARDED: EnrollmentEventRef = {
  node_id: "a1",
  idempotency_key: "a1:1:descartado",
  event_type: "turn_discarded",
  payload: { motivo: "inscricao_pausada" },
};

function scenario(events: EnrollmentEventRef[]) {
  const jobs: FollowupJobRequest[] = [];
  const patches: Array<Record<string, unknown>> = [];
  const eventsRecorded: string[] = [];

  const db: AdminClient = {
    async claimDueEnrollments() {
      return [enrollmentRetomado()];
    },
    async loadFlowGraph() {
      return GRAPH;
    },
    async loadLeadFacts() {
      return { lead_stage: "etapa-a", tags: [], contact_name: "Client", custom_fields: {} };
    },
    async loadEnrollmentEvents() {
      return events;
    },
    async insertEnrollmentEvent(event) {
      eventsRecorded.push(event.event_type);
      return { inserted: true };
    },
    async updateEnrollment(id, org, patch) {
      patches.push(patch as Record<string, unknown>);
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
    clock: () => new Date("2026-10-04T12:00:00.000Z"),
    enqueueJob: async (job) => {
      jobs.push(job);
    },
  };

  return { deps, jobs, patches, eventosGravados: eventsRecorded };
}

describe("#2262 — shift dropped during pause is not requeued on resume", () => {
  it("⭐ BEFORE (without the trail): the resumption only rechecks — no new shift comes out, the pace remains still", async () => {
    const c = scenario([SHIFT_QUEUED]);

    const summary = await runFollowupTick(c.deps);

    expect(summary.failed, "o tick não deveria falhar").toBe(0);
    expect(summary.dead, "o dead-man ainda não cobrou").toBe(0);
    expect(c.jobs, "sem turn_discarded a retomada não reenfileira nada").toHaveLength(0);
    expect(c.eventosGravados).toEqual(["action_recheck"]);
    expect(c.patches[0]).toMatchObject({ current_node_id: "a1", status: "active" });
  });

  it("⭐ AFTER (with the trail recorded by the pause): the resumption queues ONE new sending shift", async () => {
    const c = scenario([SHIFT_QUEUED, SHIFT_DISCARDED]);

    const summary = await runFollowupTick(c.deps);

    expect(summary.failed).toBe(0);
    expect(summary.scheduled).toBe(1);
    expect(c.jobs, "o rastro turn_discarded tem de virar um turno novo").toHaveLength(1);
    expect(c.jobs[0]?.payload.purpose).toBe("send_message");
    expect(c.jobs[0]?.payload.followup_enrollment_id).toBe("e1");
    expect(c.jobs[0]?.payload.node_id).toBe("a1");


    expect(c.eventosGravados).toEqual(["turn_enqueued"]);
    expect(c.patches[0]).toMatchObject({ current_node_id: "a1", status: "active" });
  });

  it("the trail also ZEROES the dead-man's budget — the recovery is not born due to rechecks", async () => {
    expect(rechecksOciososDaAcao([SHIFT_QUEUED, SHIFT_DISCARDED], "a1")).toBe(0);

    expect(rechecksOciososDaAcao([SHIFT_QUEUED], "a1")).toBe(1);
  });
});
