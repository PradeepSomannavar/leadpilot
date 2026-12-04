import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { createFollowupTurnHandler, type FollowupTurnDeps } from "@/lib/agent-engine/agent/followup-turn";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import type { Logger } from "@/lib/agent-engine/obs/logger";
import { claimOfJob } from "@/lib/agent-engine/queue/claim";
import { claimJobs, completeJob, failJob } from "@/lib/agent-engine/queue/queue";
import { runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { flowGraphSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import { completeTurnForEnrollment, createPgAdminClient } from "@/lib/followup/turn-bridge";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";

import { isolarFixtureDeFollowup } from "./followup-isolamento";
import { relogioAncoradoNoBanco } from "./followup-relogio";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

afterAll(async () => {
  await pool.end();
});

const WORKER = "classificar-espera";
const GRACE_MS = 24 * 60 * 60 * 1000;
const SEND = "Oi! Posso te mandar o link do plano?";
const log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const P = { x: 0, y: 0 };
const GRAPH: FlowGraph = {
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: P, config: {} },
    { id: "a1", type: "action", label: "Oferta", position: P, config: { mode: "text", body: SEND } },
    {
      id: "c1",
      type: "ai_classify",
      label: "Classify reply",
      position: P,
      config: { classes: ["quer", "não quer"], grace_timeout_ms: GRACE_MS, target: "last_reply" },
    },
    { id: "e_quer", type: "end", label: "Quer", position: P, config: { outcome: "converted" } },
    { id: "e_nao", type: "end", label: "Não quer", position: P, config: { outcome: "exhausted" } },
    { id: "e_sem", type: "end", label: "No response", position: P, config: { outcome: "exhausted" } },
    { id: "e_outros", type: "end", label: "Outros", position: P, config: { outcome: "exhausted" } },
  ],
  edges: [
    { id: "t1-a1", source: "t1", target: "a1", priority: 0, condition: { type: "always" } },
    { id: "a1-c1", source: "a1", target: "c1", priority: 0, condition: { type: "always" } },
    { id: "c1-quer", source: "c1", target: "e_quer", priority: 0, condition: { type: "class_match", value: "quer" } },
    { id: "c1-nao", source: "c1", target: "e_nao", priority: 0, condition: { type: "class_match", value: "não quer" } },
    { id: "c1-sem", source: "c1", target: "e_sem", priority: 0, condition: { type: "class_match", value: "no_reply" } },
    { id: "c1-outros", source: "c1", target: "e_outros", priority: 0, condition: { type: "always" } },
  ],
};



let promptsToTemplate: string[] = [];
const registry = createFakeRegistry((async (options: { prompt: unknown }) => {
  promptsToTemplate.push(JSON.stringify(options.prompt));
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ class: "quer" }) }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
    warnings: [],
  };
}) as never);


const turnDeps: FollowupTurnDeps = {
  crmCfg: { supabase: {} as never } as never,
  llmCfg: { anthropicApiKey: "fake" } as never,
  knobs: {
    historyLimit: 20,
    maxContextTokens: 4000,
    notesIndexMaxTokens: 500,
    maxSteps: 12,
    queuedRetryDelayMs: 1000,
    breaker: {
      exactFailureWarn: 2,
      exactFailureBlock: 5,
      sameToolFailureWarn: 3,
      sameToolFailureHalt: 8,
      noProgressWarn: 3,
      noProgressBlock: 5,
    },
    followupAi: { model: "claude-sonnet-4-6" },
  },
  log,
  registry,
  completeFollowupTurn: (p, { organizationId, enrollmentId, nodeId, jobId, jobClaim, result }) =>
    completeTurnForEnrollment(createPgAdminClient(p), organizationId, enrollmentId, nodeId, result, undefined, jobId, jobClaim),
};
const handler = createFollowupTurnHandler(turnDeps);



async function enfileirarProduction(job: FollowupJobRequest): Promise<void> {
  await pool.query(
    `insert into job_queue (organization_id, contact_id, kind, payload) values ($1, $2, 'followup_turn', $3)`,
    [job.organization_id, job.contact_id, job.payload],
  );
}

const tickDeps: TickDeps = {
  db: createPgAdminClient(pool),
  clock: relogioAncoradoNoBanco(),
  enqueueJob: enfileirarProduction,
};

async function tick(): Promise<void> {
  const r = await runFollowupTick(tickDeps, { limit: 5 });


  expect(r.failed, "o tick falhou num enrollment — ver last_error").toBe(0);
}

async function winNow(enrollmentId: string): Promise<void> {
  await pool.query(`update followup_enrollments set next_eval_at = now() - interval '1 second' where id = $1`, [
    enrollmentId,
  ]);
}

async function enrollment(id: string): Promise<{ current_node_id: string; status: string; next_eval_at: Date | null; last_error: string | null }> {
  const { rows } = await pool.query(
    `select current_node_id, status, next_eval_at, last_error from followup_enrollments where id = $1`,
    [id],
  );
  return rows[0];
}

async function events(id: string): Promise<{ node_id: string; event_type: string; payload: Record<string, unknown> }[]> {
  const { rows } = await pool.query(
    `select node_id, event_type, payload from followup_enrollment_events where enrollment_id = $1 order by created_at, id`,
    [id],
  );
  return rows;
}

async function jobsPending(enrollmentId: string): Promise<{ id: string; payload: Record<string, unknown> }[]> {
  const { rows } = await pool.query(
    `select id, payload from job_queue
      where kind = 'followup_turn' and status = 'pending' and payload->>'followup_enrollment_id' = $1
      order by created_at`,
    [enrollmentId],
  );
  return rows;
}


async function reivindicar(jobId: string) {
  const [job] = await claimJobs(pool, { workerId: WORKER, maxConcurrency: 5, batchSize: 1 });
  expect(job?.id, "o claim do worker pegou outro job").toBe(jobId);
  return job!;
}


async function runJobsOfFlow(enrollmentId: string): Promise<number> {
  const pending = await jobsPending(enrollmentId);
  for (const p of pending) {
    const job = await reivindicar(p.id);
    try {
      await handler(job, pool, { workerId: WORKER });
      await completeJob(pool, job.id, WORKER);
    } catch (err) {
      await failJob(pool, job.id, WORKER, err);
      throw err;
    }
  }
  return pending.length;
}

async function message(c: Scenario, direction: "inbound" | "outbound", text: string, agoSeconds: number): Promise<void> {
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1, $2, $3, $4, $5, 'text', $6, $7, $8, $9, now() - make_interval(secs => $10))`,
    [
      randomUUID(),
      c.org,
      c.conversa,
      c.sessao,
      c.contato,
      direction,
      direction === "inbound" ? "delivered" : "sent",
      text,
      direction === "inbound" ? "external_device" : "ai",
      agoSeconds,
    ],
  );
}

interface Scenario {
  org: string;
  contato: string;
  conversa: string;
  sessao: string;
  enrollmentId: string;
}

async function scenarioUntilSort(): Promise<Scenario> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Classificar Espera', 'Classificar Espera')`,
    [org, `classificar-espera-${org}`],
  );
  const { rows: ct } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name, phone_number) values ($1, 'Lead', '+5511900001746') returning id`,
    [org],
  );
  const contact = ct[0]!.id;
  const origin = await createOrigemDeFollowup(pool, org, contact);
  const { rows: cv } = await pool.query<{ channel_session_id: string }>(
    `select channel_session_id from conversations where id = $1`,
    [origin.conversation_id],
  );
  await pool.query(`update conversations set service_started_at = now() - interval '1 hour' where id = $1`, [
    origin.conversation_id,
  ]);
  const partial = { org, contato: contact, conversa: origin.conversation_id, sessao: cv[0]!.channel_session_id };
  await message({ ...partial, enrollmentId: "" }, "inbound", "oi, queria saber do plano", 50 * 60);

  const boundary = await createOrigemDeFollowup(pool, org, contact);

  const { rows: see } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [org, JSON.stringify(GRAPH)],
  );
  const { rows: ptr } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, 'Oferta com classificação', 'active', $2) returning id`,
    [org, see[0]!.id],
  );
  const { rows: en } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at,
        steps_taken, conversation_id, service_boundary)
     values ($1, $2, $3, $4, 't1', 'active', now() - interval '1 second', 0, $5, $6::jsonb)
     returning id`,
    [org, ptr[0]!.id, see[0]!.id, contact, boundary.conversation_id, JSON.stringify(boundary)],
  );
  const c: Scenario = { ...partial, enrollmentId: en[0]!.id };

  await tick();
  expect((await enrollment(c.enrollmentId)).current_node_id).toBe("a1");
  await winNow(c.enrollmentId);
  await tick();

  const [send] = await jobsPending(c.enrollmentId);
  expect(send?.payload).toMatchObject({ node_id: "a1", purpose: "send_message", fixed_body: SEND });
  const job = await reivindicar(send!.id);
  await message(c, "outbound", SEND, 60);
  await completeTurnForEnrollment(
    createPgAdminClient(pool),
    org,
    c.enrollmentId,
    "a1",
    { kind: "sent" },
    undefined,
    job.id,
    claimOfJob(job),
  );
  await completeJob(pool, job.id, WORKER);
  expect((await enrollment(c.enrollmentId)).current_node_id).toBe("c1");

  await winNow(c.enrollmentId);
  await tick();
  return c;
}

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
  await pool.query(`delete from job_queue where kind = 'followup_turn'`);
  promptsToTemplate = [];
});

describe("the test graph is what the constructor publishes", () => {
  it("passes schema and production publish validator", () => {
    flowGraphSchema.parse(GRAPH);
    expect(validateFlowForPublish(GRAPH)).toEqual({ ok: true });
  });
});

describe("sort the answer wait for the answer", () => {
  it("positive control: the engine puts the enrollment in the class and the entire job runs through the real handler, without calling the model", async () => {
    const c = await scenarioUntilSort();

    const before = await enrollment(c.enrollmentId);
    expect(before.current_node_id).toBe("c1");
    expect(before.status).toBe("waiting_reply");
    expect((await events(c.enrollmentId)).map((e) => e.event_type)).toContain("action_sent");

    await runJobsOfFlow(c.enrollmentId);

    const { rows } = await pool.query<{ status: string }>(
      `select status from job_queue where kind = 'followup_turn' and payload->>'followup_enrollment_id' = $1`,
      [c.enrollmentId],
    );
    expect(rows.every((r) => r.status === "done")).toBe(true);
    expect(promptsToTemplate).toHaveLength(0);
  });

  it("without a response from the client, the job does NOT consume the wait: the enrollment continues in the class, in waiting_reply, with no output no_reply", async () => {
    const c = await scenarioUntilSort();
    const before = Date.now();

    await runJobsOfFlow(c.enrollmentId);

    const after = await enrollment(c.enrollmentId);
    const evs = await events(c.enrollmentId);
    expect(
      { no: after.current_node_id, status: after.status, classificacoes: evs.filter((e) => e.event_type === "ai_classified") },
      "o job de classificar avançou o enrollment sem resposta do cliente",
    ).toEqual({ no: "c1", status: "waiting_reply", classificacoes: [] });

    expect(new Date(after.next_eval_at!).getTime()).toBeGreaterThan(before + GRACE_MS - 60_000);
    expect(promptsToTemplate).toHaveLength(0);
  });

  it("control 1: with a response from the lead after sending, the job classifies by the model and follows the class edge", async () => {
    const c = await scenarioUntilSort();
    await message(c, "inbound", "quero sim, me manda o link", 0);

    await runJobsOfFlow(c.enrollmentId);

    expect(promptsToTemplate).toHaveLength(1);
    expect(promptsToTemplate[0]).toContain("quero sim, me manda o link");
    expect(promptsToTemplate[0]).not.toContain("oi, queria saber do plano");
    const after = await enrollment(c.enrollmentId);
    expect(after.current_node_id).toBe("e_quer");
    const classified = (await events(c.enrollmentId)).filter((e) => e.event_type === "ai_classified");
    expect(classified).toEqual([expect.objectContaining({ node_id: "c1", payload: { class: "quer" } })]);
  });

  it("control 2: without response and with the grace period expired, the engine TICK routes no_reply without calling the model", async () => {
    const c = await scenarioUntilSort();

    await pool.query(
      `delete from job_queue where kind = 'followup_turn' and status = 'pending' and payload->>'followup_enrollment_id' = $1`,
      [c.enrollmentId],
    );
    await winNow(c.enrollmentId);

    await tick();

    const after = await enrollment(c.enrollmentId);
    expect(after.current_node_id).toBe("e_sem");
    const evs = await events(c.enrollmentId);
    expect(evs.filter((e) => e.event_type === "ai_classified")).toEqual([]);
    expect(evs.at(-1)).toMatchObject({ node_id: "c1", event_type: "node_advanced" });
    expect(promptsToTemplate).toHaveLength(0);
  });
});
