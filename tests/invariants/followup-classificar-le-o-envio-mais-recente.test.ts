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

const WORKER = "classificar-envio-recente";
const GRACE_MS = 24 * 60 * 60 * 1000;
const SEND = "Oi! Posso te mandar o link do plano?";
const SECOND_SEND = "Tudo bem! E se eu te mandar uma proposta com desconto?";
const REFUSAL = "agora não, obrigado";
const log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const P = { x: 0, y: 0 };
const sort = (id: string, label: string) => ({
  id,
  type: "ai_classify" as const,
  label,
  position: P,
  config: { classes: ["quer", "não quer"], grace_timeout_ms: GRACE_MS, target: "last_reply" as const },
});


const GRAPH: FlowGraph = {
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: P, config: {} },
    { id: "a1", type: "action", label: "Oferta", position: P, config: { mode: "text", body: SEND } },
    sort("c1", "Classify reply"),
    { id: "a2", type: "action", label: "Segunda oferta", position: P, config: { mode: "text", body: SECOND_SEND } },
    sort("c2", "Classificar de novo"),
    { id: "e_quer", type: "end", label: "Quer", position: P, config: { outcome: "converted" } },
    { id: "e_nao", type: "end", label: "Desiste", position: P, config: { outcome: "exhausted" } },
    { id: "e_sem", type: "end", label: "No response", position: P, config: { outcome: "exhausted" } },
    { id: "e_outros", type: "end", label: "Outros", position: P, config: { outcome: "exhausted" } },
  ],
  edges: [
    { id: "t1-a1", source: "t1", target: "a1", priority: 0, condition: { type: "always" } },
    { id: "a1-c1", source: "a1", target: "c1", priority: 0, condition: { type: "always" } },
    { id: "c1-quer", source: "c1", target: "e_quer", priority: 0, condition: { type: "class_match", value: "quer" } },
    { id: "c1-nao", source: "c1", target: "a2", priority: 0, condition: { type: "class_match", value: "não quer" } },
    { id: "c1-sem", source: "c1", target: "e_sem", priority: 0, condition: { type: "class_match", value: "no_reply" } },
    { id: "c1-outros", source: "c1", target: "e_outros", priority: 0, condition: { type: "always" } },
    { id: "a2-c2", source: "a2", target: "c2", priority: 0, condition: { type: "always" } },
    { id: "c2-quer", source: "c2", target: "e_quer", priority: 0, condition: { type: "class_match", value: "quer" } },
    { id: "c2-nao", source: "c2", target: "e_nao", priority: 0, condition: { type: "class_match", value: "não quer" } },
    { id: "c2-sem", source: "c2", target: "e_sem", priority: 0, condition: { type: "class_match", value: "no_reply" } },
    { id: "c2-outros", source: "c2", target: "e_outros", priority: 0, condition: { type: "always" } },
  ],
};



let promptsToTemplate: string[] = [];
let classOfDouble = "não quer";
const registry = createFakeRegistry((async (options: { prompt: unknown }) => {
  promptsToTemplate.push(JSON.stringify(options.prompt));
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ class: classOfDouble }) }],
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

async function enrollment(id: string): Promise<{ current_node_id: string; status: string; last_error: string | null }> {
  const { rows } = await pool.query(`select current_node_id, status, last_error from followup_enrollments where id = $1`, [id]);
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

interface Scenario {
  org: string;
  contato: string;
  conversa: string;
  sessao: string;
  enrollmentId: string;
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


const oneLittle = () => new Promise((r) => setTimeout(r, 1100));

async function send(c: Scenario, nodeId: string, text: string, agoSeconds: number): Promise<void> {
  await winNow(c.enrollmentId);
  await tick();
  const [sendLocal] = await jobsPending(c.enrollmentId);
  expect(sendLocal?.payload).toMatchObject({ node_id: nodeId, purpose: "send_message", fixed_body: text });
  const job = await reivindicar(sendLocal!.id);
  await message(c, "outbound", text, agoSeconds);
  await completeTurnForEnrollment(createPgAdminClient(pool), c.org, c.enrollmentId, nodeId, { kind: "sent" }, undefined, job.id, claimOfJob(job));
  await completeJob(pool, job.id, WORKER);
}

async function scenario(): Promise<Scenario> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Classificar Recente', 'Classificar Recente')`,
    [org, `classificar-recente-${org}`],
  );
  const { rows: ct } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name, phone_number) values ($1, 'Lead', '+5511900001748') returning id`,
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
     values ($1, 'Oferta e insistência', 'active', $2) returning id`,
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
  await send(c, "a1", SEND, 60);
  expect((await enrollment(c.enrollmentId)).current_node_id).toBe("c1");
  await winNow(c.enrollmentId);
  await tick();
  expect(await enrollment(c.enrollmentId)).toMatchObject({ current_node_id: "c1", status: "waiting_reply" });
  return c;
}

async function untilSecondSort(responseSecond?: string): Promise<Scenario> {
  const c = await scenario();
  await message(c, "inbound", REFUSAL, 0);
  expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);
  expect((await enrollment(c.enrollmentId)).current_node_id).toBe("a2");
  expect(promptsToTemplate).toHaveLength(1);
  expect(promptsToTemplate[0]).toContain(REFUSAL);

  await oneLittle();
  await send(c, "a2", SECOND_SEND, 0);
  expect((await enrollment(c.enrollmentId)).current_node_id).toBe("c2");
  if (responseSecond !== undefined) {
    await oneLittle();
    await message(c, "inbound", responseSecond, 0);
  }
  await winNow(c.enrollmentId);
  await tick();
  expect(await enrollment(c.enrollmentId)).toMatchObject({ current_node_id: "c2", status: "waiting_reply" });
  return c;
}

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
  await pool.query(`delete from job_queue where kind = 'followup_turn'`);
  promptsToTemplate = [];
  classOfDouble = "não quer";
});

describe("the test graph is what the constructor publishes", () => {
  it("passes schema and production publish validator", () => {
    flowGraphSchema.parse(GRAPH);
    expect(validateFlowForPublish(GRAPH)).toEqual({ ok: true });
  });
});

describe("the 2nd ranker reads the response to the 2nd submission, never the response to the 1st", () => {
  it("no response to the 2nd offer: the 2nd class WAIT — the refusal to the 1st is not classified again", async () => {
    const c = await untilSecondSort();

    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    expect(await enrollment(c.enrollmentId)).toMatchObject({ current_node_id: "c2", status: "waiting_reply", last_error: null });
    expect(promptsToTemplate, "o 2º classificar chamou o modelo com uma resposta que não era à 2ª oferta").toHaveLength(1);
    const inSecond = (await events(c.enrollmentId)).filter((e) => e.node_id === "c2");
    expect(inSecond.map((e) => e.event_type)).toEqual(["classify_enqueued", "classify_waiting"]);


    await winNow(c.enrollmentId);
    await tick();
    expect((await enrollment(c.enrollmentId)).current_node_id).toBe("e_sem");
    const output = (await events(c.enrollmentId)).filter((e) => e.node_id === "c2" && e.event_type === "node_advanced");
    expect(output.map((e) => e.payload)).toEqual([{ next_node_id: "e_sem", class: "no_reply" }]);
    expect(promptsToTemplate).toHaveLength(1);
  });

  it("control: WITH response to the 2nd offer, the 2nd classifier reads the NEW response and leaves her class", async () => {
    const c = await untilSecondSort("pode ser, me manda a proposta");
    classOfDouble = "quer";

    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    expect((await enrollment(c.enrollmentId)).current_node_id).toBe("e_quer");
    expect(promptsToTemplate).toHaveLength(2);
    expect(promptsToTemplate[1]).toContain("pode ser, me manda a proposta");
    expect(promptsToTemplate[1]).not.toContain(REFUSAL);
  });
});
