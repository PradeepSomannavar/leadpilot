import { criarOrigemDeFollowup } from "./followup-service-origin";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { completeTurnForEnrollment, createPgAdminClient } from "@/lib/followup/turn-bridge";
import { flowGraphSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import { followupTurnPayloadSchema } from "@/lib/agent-engine/agent/followup-turn";

import { isolarFixtureDeFollowup } from "./followup-isolamento";
import { relogioAncoradoNoBanco } from "./followup-relogio";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

afterAll(async () => {
  await pool.end();
});

const db = createPgAdminClient(pool);



async function seedOrg(org: string): Promise<void> {
  const name = `followup-turn-bridge-${org.slice(0, 8)}`;
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [org, name, name, name],
  );
}

async function seedContact(org: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name) values ($1, 'Turn Bridge Contact') returning id`,
    [org],
  );
  return rows[0]!.id;
}

async function seedFlow(org: string, graph: FlowGraph): Promise<{ pointerId: string; versionId: string }> {
  const { rows: versionRows } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(graph)],
  );
  const versionId = versionRows[0]!.id;
  const { rows: pointerRows } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, 'active', $3) returning id`,
    [org, `Turn Bridge Flow ${Date.now()}-${Math.random()}`, versionId],
  );
  return { pointerId: pointerRows[0]!.id, versionId };
}

async function seedEnrollment(params: {
  org: string;
  pointerId: string;
  versionId: string;
  contactId: string;
  currentNodeId: string;
  status?: string;
  stepsTaken?: number;
}): Promise<string> {
  const boundary = await criarOrigemDeFollowup(pool, params.org, params.contactId);
  const { rows } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, steps_taken, conversation_id, service_boundary)
     values ($1, $2, $3, $4, $5, $6, now() - interval '1 second', $7, $8, $9::jsonb)
     returning id`,
    [params.org, params.pointerId, params.versionId, params.contactId, params.currentNodeId, params.status ?? "active", params.stepsTaken ?? 0, boundary.conversation_id, JSON.stringify(boundary)],
  );
  return rows[0]!.id;
}

async function getEnrollment(id: string): Promise<Record<string, unknown>> {
  const { rows } = await pool.query(`select * from followup_enrollments where id = $1`, [id]);
  return rows[0]!;
}

function makeTickDeps(jobs: FollowupJobRequest[]): TickDeps {
  return { db, clock: relogioAncoradoNoBanco(), enqueueJob: async (job) => void jobs.push(job) };
}



const ACTION_GRAPH: FlowGraph = {
  nodes: [
    { id: "a1", type: "action", label: "Send", position: { x: 0, y: 0 }, config: { mode: "ai_message", prompt_hint: "lembre o lead" } },
    { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [{ id: "a1-e1", source: "a1", target: "e1", priority: 0, condition: { type: "always" } }],
};

const CLASSIFY_GRAPH: FlowGraph = {
  nodes: [
    {
      id: "ac1",
      type: "ai_classify",
      label: "Classify",
      position: { x: 0, y: 0 },
      config: { classes: ["hot", "cold"], grace_timeout_ms: 900_000, target: "last_reply" },
    },
    { id: "hot-node", type: "end", label: "Hot", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
    { id: "no-reply-node", type: "end", label: "NoReply", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
  ],
  edges: [
    { id: "ac1-hot", source: "ac1", target: "hot-node", priority: 5, condition: { type: "class_match", value: "hot" } },
    { id: "ac1-noreply", source: "ac1", target: "no-reply-node", priority: 0, condition: { type: "class_match", value: "no_reply" } },
  ],
};


const SMART_WAIT_GRAPH: FlowGraph = {
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    {
      id: "w1",
      type: "wait",
      label: "Wait smart",
      position: { x: 0, y: 0 },
      config: { mode: "smart", min_ms: 600_000, max_ms: 1_800_000, guidance: "não insistir de madrugada" },
    },
    { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [
    { id: "t1-w1", source: "t1", target: "w1", priority: 0, condition: { type: "always" } },
    { id: "w1-e1", source: "w1", target: "e1", priority: 0, condition: { type: "always" } },
  ],
};


const FIXED_WAIT_GRAPH: FlowGraph = {
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    {
      id: "w1",
      type: "wait",
      label: "Wait fixo",
      position: { x: 0, y: 0 },
      config: { mode: "fixed", duration_ms: 600_000 },
    },
    { id: "e1", type: "end", label: "Done", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [
    { id: "t1-w1", source: "t1", target: "w1", priority: 0, condition: { type: "always" } },
    { id: "w1-e1", source: "w1", target: "e1", priority: 0, condition: { type: "always" } },
  ],
};

beforeAll(() => {
  flowGraphSchema.parse(ACTION_GRAPH);
  flowGraphSchema.parse(CLASSIFY_GRAPH);
  flowGraphSchema.parse(SMART_WAIT_GRAPH);
  flowGraphSchema.parse(FIXED_WAIT_GRAPH);
});

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
});



describe("completeTurnForEnrollment — action node, complete cycle", () => {
  it("engine queues the turn; completeTurnForEnrollment('sent') advances enrollment", async () => {
    const org = "bbbbbbb1-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, ACTION_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "a1" });

    const jobs: FollowupJobRequest[] = [];
    const tick = await runFollowupTick(makeTickDeps(jobs), { limit: 5 });
    expect(tick.scheduled).toBe(1);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.payload).toMatchObject({ followup_enrollment_id: enrollmentId, node_id: "a1", purpose: "send_message", prompt_hint: "lembre o lead" });

    const afterEnqueue = await getEnrollment(enrollmentId);
    expect(afterEnqueue.current_node_id).toBe("a1");
    expect(afterEnqueue.status).toBe("active");

    await completeTurnForEnrollment(db, org, enrollmentId, "a1", { kind: "sent" });

    const afterComplete = await getEnrollment(enrollmentId);
    expect(afterComplete.current_node_id).toBe("e1");
    expect(afterComplete.status).toBe("active");

    const { rows: events } = await pool.query(
      `select event_type, idempotency_key from followup_enrollment_events where enrollment_id = $1 order by created_at`,
      [enrollmentId],
    );
    expect(events.map((e: { event_type: string }) => e.event_type)).toEqual(["turn_enqueued", "action_sent"]);
  });

  it("double completion of the SAME step (idempotency_key colliding) is no-op — does not re-advance or duplicate event", async () => {
    const org = "bbbbbbb2-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, ACTION_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "a1" });

    const jobs: FollowupJobRequest[] = [];
    await runFollowupTick(makeTickDeps(jobs), { limit: 5 });

    await pool.query(
      `insert into followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
       values ($1, $2, 'a1', 'action_sent', '{}', 'a1:1')`,
      [org, enrollmentId],
    );

    await completeTurnForEnrollment(db, org, enrollmentId, "a1", { kind: "sent" });

    const after = await getEnrollment(enrollmentId);
    expect(after.current_node_id).toBe("a1");
    expect(after.steps_taken).toBe(1);

    const { rows: events } = await pool.query(
      `select count(*) as n from followup_enrollment_events where enrollment_id = $1 and idempotency_key = 'a1:1'`,
      [enrollmentId],
    );
    expect(Number(events[0].n)).toBe(1);
  });
});



describe("completeTurnForEnrollment — ai_classify node, class → edge", () => {
  it("exact class routes to corresponding class_match edge", async () => {
    const org = "bbbbbbb3-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, CLASSIFY_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "ac1", stepsTaken: 3 });

    await completeTurnForEnrollment(db, org, enrollmentId, "ac1", { kind: "classified", class: "hot" });

    const after = await getEnrollment(enrollmentId);
    expect(after.current_node_id).toBe("hot-node");
    expect(after.steps_taken).toBe(4);
  });
});



describe("runFollowupTick — ai_classify grace wins without sorting: no_reply without requeuing", () => {
  it("1st tick queues classify; 2nd tick (grace elapsed) advances via 'no_reply' WITHOUT queuing again", async () => {
    const org = "bbbbbbb4-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, CLASSIFY_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "ac1" });

    const jobs: FollowupJobRequest[] = [];
    const tick1 = await runFollowupTick(makeTickDeps(jobs), { limit: 5 });
    expect(tick1.scheduled).toBe(1);
    expect(jobs).toHaveLength(1);

    const afterTick1 = await getEnrollment(enrollmentId);
    expect(afterTick1.status).toBe("waiting_reply");
    expect(afterTick1.current_node_id).toBe("ac1");



    await pool.query(`update followup_enrollments set next_eval_at = now() - interval '1 second' where id = $1`, [
      enrollmentId,
    ]);

    const tick2 = await runFollowupTick(makeTickDeps(jobs), { limit: 5 });
    expect(tick2.advanced).toBe(1);
    expect(jobs).toHaveLength(1);

    const afterTick2 = await getEnrollment(enrollmentId);
    expect(afterTick2.current_node_id).toBe("no-reply-node");
    expect(afterTick2.status).toBe("active");

    const { rows: events } = await pool.query(
      `select event_type from followup_enrollment_events where enrollment_id = $1 order by created_at`,
      [enrollmentId],
    );
    expect(events.map((e: { event_type: string }) => e.event_type)).toEqual(["classify_enqueued", "node_advanced"]);
  });
});



describe("time plan — drive decides, wait obeys", () => {
  it("complete cycle: the trigger asks for the plan, the bridge writes, and the wait uses the PLANNED instant (not the maximum)", async () => {
    const org = "bbbbbbb5-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, SMART_WAIT_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "t1" });


    const jobs: FollowupJobRequest[] = [];
    await runFollowupTick(makeTickDeps(jobs), { limit: 5 });
    const planJob = jobs.find((j) => j.payload.followup_enrollment_id === enrollmentId);
    expect(planJob?.payload).toMatchObject({ node_id: "t1", purpose: "plan_timing" });
    expect(planJob?.payload.waits).toEqual([
      {
        node_id: "w1",
        label: "Wait smart",
        min_ms: 600_000,
        max_ms: 1_800_000,
        guidance: "não insistir de madrugada",
      },
    ]);

    const accepted = followupTurnPayloadSchema.parse(planJob!.payload);
    expect(accepted.purpose).toBe("plan_timing");
    expect(accepted.waits).toEqual(planJob!.payload.waits);
    expect((await getEnrollment(enrollmentId)).current_node_id).toBe("t1");


    await completeTurnForEnrollment(db, org, enrollmentId, "t1", {
      kind: "planned",
      modelo: "anthropic/claude-sonnet-4-6",
      propostas: [{ node_id: "w1", aguardar_ms: 900_000, motivo: "lead engajado, retomar no mesmo dia" }],
    });

    const planejado = await getEnrollment(enrollmentId);
    expect(planejado.current_node_id).toBe("w1");
    const plan = planejado.timing_plan as { esperas: Record<string, { escolhido_ms: number; motivo: string }> };
    expect(plan.esperas.w1).toMatchObject({
      escolhido_ms: 900_000,
      motivo: "lead engajado, retomar no mesmo dia",
      clampado: false,
    });

    await pool.query(`update followup_enrollments set next_eval_at = now() - interval '1 second' where id = $1`, [
      enrollmentId,
    ]);
    const before = Date.now();
    await runFollowupTick(makeTickDeps(jobs), { limit: 5 });
    const waiting = await getEnrollment(enrollmentId);
    expect(waiting.current_node_id).toBe("w1");
    const nextEvalAt = new Date(waiting.next_eval_at as string).getTime();
    expect(nextEvalAt).toBeGreaterThanOrEqual(before + 900_000 - 2_000);
    expect(nextEvalAt).toBeLessThan(before + 900_000 + 5_000);

    expect(nextEvalAt).toBeLessThan(before + 1_800_000 - 60_000);
  });

  it("proposal above the maximum is stapled to the node, with the original request preserved", async () => {
    const org = "bbbbbbb6-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, SMART_WAIT_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "t1", stepsTaken: 2 });

    await completeTurnForEnrollment(db, org, enrollmentId, "t1", {
      kind: "planned",
      modelo: "m",
      propostas: [{ node_id: "w1", aguardar_ms: 3 * 86_400_000, motivo: "esperar 3 dias" }],
    });

    const plan = (await getEnrollment(enrollmentId)).timing_plan as {
      esperas: Record<string, { escolhido_ms: number; proposto_ms: number; clampado: boolean }>;
    };
    expect(plan.esperas.w1).toMatchObject({
      escolhido_ms: 1_800_000,
      proposto_ms: 3 * 86_400_000,
      clampado: true,
    });
  });

  it("flow WITHOUT adaptive wait does not ask for any plan — the activation does not pay model", async () => {
    const org = "bbbbbbb7-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, FIXED_WAIT_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "t1" });

    const jobs: FollowupJobRequest[] = [];
    await runFollowupTick(makeTickDeps(jobs), { limit: 5 });

    expect(jobs.some((j) => j.payload.followup_enrollment_id === enrollmentId)).toBe(false);
    const after = await getEnrollment(enrollmentId);
    expect(after.current_node_id).toBe("w1");
    expect(after.timing_plan).toBeNull();
  });

  it("Unplanned enrollment in adaptive standby drops to maximum — v1 compatibility", async () => {
    const org = "bbbbbbb8-0000-4000-8000-000000000001";
    await seedOrg(org);
    const contactId = await seedContact(org);
    const { pointerId, versionId } = await seedFlow(org, SMART_WAIT_GRAPH);
    const enrollmentId = await seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "w1", stepsTaken: 2 });

    const before = Date.now();
    await runFollowupTick(makeTickDeps([]), { limit: 5 });

    const after = await getEnrollment(enrollmentId);
    const nextEvalAt = new Date(after.next_eval_at as string).getTime();
    expect(nextEvalAt).toBeGreaterThanOrEqual(before + 1_800_000 - 2_000);
  });
});
