import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/types";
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

function enrollment(currentNodeId: string): EnrollmentRow {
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
  };
}

function graph(): unknown {
  const inValue = [
    { id: "n1", type: "trigger", label: "nó n1", position: { x: 0, y: 0 }, config: {} },
    { id: "n2", type: "move_lead", label: "nó n2", position: { x: 100, y: 0 }, config: { stage_id: STAGE } },
    { id: "fim", type: "end", label: "nó fim", position: { x: 200, y: 0 }, config: { outcome: "converted" } },
  ];
  return {
    nodes: inValue,
    edges: inValue.slice(0, -1).map((n, i) => ({
      id: `e-${n.id}-${inValue[i + 1]!.id}`,
      source: n.id,
      target: inValue[i + 1]!.id,
      condition: { type: "always" },
    })),
  };
}

type EventRecorded = {
  event_type: string;
  node_id: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
};


function scenario(failureInInsertTrace: boolean) {
  const events: EventRecorded[] = [];
  const patches: Array<Record<string, unknown>> = [];
  const jobs: FollowupJobRequest[] = [];
  const queue = [enrollment("n2")];

  const db: AdminClient = {
    async claimDueEnrollments() {
      return queue.splice(0, queue.length);
    },
    async loadFlowGraph() {
      return flowGraphSchema.parse(graph());
    },
    async loadLeadFacts() {
      return { lead_stage: "etapa-a", tags: [], contact_name: null, custom_fields: {} };
    },
    async loadEnrollmentEvents() {
      return [];
    },
    async insertEnrollmentEvent(event) {
      if (failureInInsertTrace && event.event_type === "move_lead_failed") {
        throw new Error("banco fora do ar");
      }
      events.push({
        event_type: event.event_type,
        node_id: event.node_id,
        payload: event.payload,
        idempotency_key: event.idempotency_key,
      });
      return { inserted: true };
    },
    async updateEnrollment(id, org, patch) {
      patches.push(patch as Record<string, unknown>);
    },
    async moverLeadNoFunil() {
      throw new ApiError(422, "lost_reason_required", undefined, "req-1", "Provide the reason for the loss.");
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

  return { deps, eventos: events, patches, jobs };
}

describe("move_lead refused leaves trace in the trail", () => {
  it("insert move_lead_failed with the message, code and own key", async () => {
    const c = scenario(false);

    const summary = await runFollowupTick(c.deps);


    expect(summary.failed).toBe(0);
    expect(summary.advanced).toBe(1);
    expect(c.patches[0]).toMatchObject({ current_node_id: "fim", steps_taken: 1 });
    expect(c.eventos).toEqual([
      { event_type: "node_advanced", node_id: "n2", payload: { next_node_id: "fim" }, idempotency_key: "n2:0" },
      {
        event_type: "move_lead_failed",
        node_id: "n2",
        payload: { error: "Provide the reason for the loss.", codigo: "lost_reason_required" },
        idempotency_key: "n2:0:falha",
      },
    ]);
  });

  it("failure to register the trail does not drop the tick", async () => {
    const c = scenario(true);

    const summary = await runFollowupTick(c.deps);

    expect(summary.failed).toBe(0);
    expect(summary.advanced).toBe(1);
    expect(c.patches[0]).toMatchObject({ current_node_id: "fim" });
    expect(c.eventos.map((e) => e.event_type)).toEqual(["node_advanced"]);
  });
});
