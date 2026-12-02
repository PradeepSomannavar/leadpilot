import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import { createFollowupTurnHandler, type FollowupTurnDeps } from "@/lib/agent-engine/agent/followup-turn";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import type { Logger } from "@/lib/agent-engine/obs/logger";
import { claimOfJob } from "@/lib/agent-engine/queue/claim";
import { claimJobs, completeJob, failJob } from "@/lib/agent-engine/queue/queue";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { descreveEvento } from "@/lib/followup/eventos-legiveis";
import { flowGraphSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import { applyReactivityEvent, LIVE_STATUSES, type ReactivityAdminClient } from "@/lib/followup/reactivity";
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

const WORKER = "classificar-ciclo";
const GRACE_MS = 24 * 60 * 60 * 1000;
const SEND = "Oi! Posso te mandar o link do plano?";
const log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };



const P = { x: 0, y: 0 };
const SORT = {
  id: "c1",
  type: "ai_classify" as const,
  label: "Classify reply",
  position: P,
  config: { classes: ["quer", "não quer"], grace_timeout_ms: GRACE_MS, target: "last_reply" as const },
};
const START_E_SEND: FlowGraph["nodes"] = [
  { id: "t1", type: "trigger", label: "Start", position: P, config: {} },
  { id: "a1", type: "action", label: "Oferta", position: P, config: { mode: "text", body: SEND } },
  SORT,
];
const EDGES_OF_SEND: FlowGraph["edges"] = [
  { id: "t1-a1", source: "t1", target: "a1", priority: 0, condition: { type: "always" } },
  { id: "a1-c1", source: "a1", target: "c1", priority: 0, condition: { type: "always" } },
];

const GRAPH: FlowGraph = {
  nodes: [
    ...START_E_SEND,
    { id: "e_quer", type: "end", label: "Quer", position: P, config: { outcome: "converted" } },
    { id: "e_nao", type: "end", label: "Não quer", position: P, config: { outcome: "exhausted" } },
    { id: "e_sem", type: "end", label: "No response", position: P, config: { outcome: "exhausted" } },
    { id: "e_outros", type: "end", label: "Outros", position: P, config: { outcome: "exhausted" } },
  ],
  edges: [
    ...EDGES_OF_SEND,
    { id: "c1-quer", source: "c1", target: "e_quer", priority: 0, condition: { type: "class_match", value: "quer" } },
    { id: "c1-nao", source: "c1", target: "e_nao", priority: 0, condition: { type: "class_match", value: "não quer" } },
    { id: "c1-sem", source: "c1", target: "e_sem", priority: 0, condition: { type: "class_match", value: "no_reply" } },
    { id: "c1-outros", source: "c1", target: "e_outros", priority: 0, condition: { type: "always" } },
  ],
};

const GRAPH_OUTCOME: FlowGraph = {
  nodes: [
    ...START_E_SEND,
    {
      id: "k1",
      type: "condition",
      label: "Desfecho não foi recusa?",
      position: P,
      config: { combinator: "and", checks: [{ field: "last_outcome", op: "neq", value: "não quer" }] },
    },
    { id: "e_quer", type: "end", label: "Quer", position: P, config: { outcome: "converted" } },
    { id: "e_sim", type: "end", label: "Tenta de novo", position: P, config: { outcome: "exhausted" } },
    { id: "e_nao", type: "end", label: "Desiste", position: P, config: { outcome: "exhausted" } },
    { id: "e_outros", type: "end", label: "Outros", position: P, config: { outcome: "exhausted" } },
  ],
  edges: [
    ...EDGES_OF_SEND,
    { id: "c1-quer", source: "c1", target: "e_quer", priority: 0, condition: { type: "class_match", value: "quer" } },
    { id: "c1-nao", source: "c1", target: "k1", priority: 0, condition: { type: "class_match", value: "não quer" } },
    { id: "c1-sem", source: "c1", target: "k1", priority: 0, condition: { type: "class_match", value: "no_reply" } },
    { id: "c1-outros", source: "c1", target: "e_outros", priority: 0, condition: { type: "always" } },
    { id: "k1-sim", source: "k1", target: "e_sim", priority: 0, condition: { type: "cond_result", value: true } },
    { id: "k1-nao", source: "k1", target: "e_nao", priority: 0, condition: { type: "cond_result", value: false } },
  ],
};



let promptsToTemplate: string[] = [];
let classOfDouble = "quer";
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


const reatividade: ReactivityAdminClient = {
  async loadConversationContactId(orgId, conversationId) {
    const { rows } = await pool.query(`select contact_id from conversations where id = $1 and organization_id = $2`, [
      conversationId,
      orgId,
    ]);
    return rows[0]?.contact_id ?? null;
  },
  async loadContactBlocked(orgId, contactId) {
    const { rows } = await pool.query(`select is_blocked from contacts where id = $1 and organization_id = $2`, [
      contactId,
      orgId,
    ]);
    return rows[0]?.is_blocked ?? false;
  },
  async loadLiveEnrollmentsForContact(orgId, contactId, statuses = LIVE_STATUSES) {
    const { rows } = await pool.query(
      `select e.id, e.status, e.current_node_id, e.steps_taken, e.pointer_id, e.updated_at, p.handoff_policy, p.trigger_config
         from followup_enrollments e join followup_flow_pointers p on p.id = e.pointer_id
        where e.organization_id = $1 and e.contact_id = $2 and e.status = any($3)`,
      [orgId, contactId, statuses],
    );
    return rows.map((r) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() }));
  },
  async insertEnrollmentEvent(event) {
    try {
      await pool.query(
        `insert into followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
         values ($1, $2, $3, $4, $5, $6)`,
        [event.organization_id, event.enrollment_id, event.node_id, event.event_type, event.payload, event.idempotency_key],
      );
      return { inserted: true };
    } catch (err) {
      if ((err as { code?: string }).code === "23505") return { inserted: false };
      throw err;
    }
  },
  async updateEnrollment(id, orgId, patch) {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return;
    await pool.query(
      `update followup_enrollments set ${entries.map(([k], n) => `${k} = $${n + 3}`).join(", ")}
        where id = $1 and organization_id = $2`,
      [id, orgId, ...entries.map(([, v]) => v)],
    );
  },
  async agoraNoBanco() {
    const { rows } = await pool.query(`select public.fn_agora() as agora`);
    return new Date(rows[0].agora).toISOString();
  },
};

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

async function events(
  id: string,
): Promise<{ id: string; node_id: string; event_type: string; payload: Record<string, unknown>; created_at: string }[]> {
  const { rows } = await pool.query(
    `select id, node_id, event_type, payload, created_at::text from followup_enrollment_events
      where enrollment_id = $1 order by created_at, id`,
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

async function jobsOfSort(enrollmentId: string): Promise<{ status: string; attempts: number }[]> {
  const { rows } = await pool.query(
    `select status, attempts from job_queue
      where kind = 'followup_turn' and payload->>'purpose' = 'classify' and payload->>'followup_enrollment_id' = $1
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


async function leadResponde(c: Scenario, text: string): Promise<void> {
  await message(c, "inbound", text, 0);
  const { rows } = await pool.query(
    `select id, organization_id, event_type, entity_kind, entity_id, payload, metadata, consumed_by, attempts, created_at
       from event_log where organization_id = $1 and event_type = 'message.received' order by created_at desc limit 1`,
    [c.org],
  );
  expect(rows[0], "o gatilho de messages não emitiu message.received").toBeTruthy();
  const row = { ...rows[0], created_at: new Date(rows[0].created_at).toISOString() } as EventRow;
  expect(await applyReactivityEvent(reatividade, () => new Date(), row)).toEqual({ matched: true, reacted: 1 });
}

async function scenario(graph: FlowGraph, signIn: boolean): Promise<Scenario> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Classificar Ciclo', 'Classificar Ciclo')`,
    [org, `classificar-ciclo-${org}`],
  );
  const { rows: ct } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name, phone_number) values ($1, 'Lead', '+5511900001747') returning id`,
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
    [org, JSON.stringify(graph)],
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

  if (signIn) {
    await winNow(c.enrollmentId);
    await tick();
    expect(await enrollment(c.enrollmentId)).toMatchObject({ current_node_id: "c1", status: "waiting_reply" });
  }
  return c;
}


async function walkUntilEnd(enrollmentId: string): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const e = await enrollment(enrollmentId);
    if (e.current_node_id.startsWith("e_")) return e.current_node_id;
    await winNow(enrollmentId);
    await tick();
  }
  return (await enrollment(enrollmentId)).current_node_id;
}

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
  await pool.query(`delete from job_queue where kind = 'followup_turn'`);
  promptsToTemplate = [];
  classOfDouble = "quer";
});

describe("the test graphs are what the constructor publishes", () => {
  it.each([
    ["classificar", GRAPH],
    ["desfecho", GRAPH_OUTCOME],
  ])("%s: passes schema and production publish validator", (name, graph) => {
    flowGraphSchema.parse(graph);
    expect(validateFlowForPublish(graph)).toEqual({ ok: true });
  });
});

describe("sort the answer: the entire cycle", () => {
  it("D: the job without response ends (1 attempt), leaves a trace of waiting in the dossier and does not change the enrollment", async () => {
    const c = await scenario(GRAPH, true);
    const before = await enrollment(c.enrollmentId);

    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);
    for (let i = 0; i < 3; i++) await tick();

    const after = await enrollment(c.enrollmentId);
    expect(await jobsOfSort(c.enrollmentId)).toEqual([{ status: "done", attempts: 1 }]);
    expect(after).toMatchObject({ current_node_id: "c1", status: "waiting_reply", last_error: null });
    expect(new Date(after.next_eval_at!).getTime()).toBe(new Date(before.next_eval_at!).getTime());
    expect(await jobsPending(c.enrollmentId)).toHaveLength(0);


    const wait = (await events(c.enrollmentId)).filter((e) => e.event_type === "classify_waiting");
    expect(wait).toHaveLength(1);
    expect(wait[0]!.node_id).toBe("c1");
    expect(new Date(String(wait[0]!.payload.until)).getTime()).toBe(new Date(after.next_eval_at!).getTime());

    const read = descreveEvento(wait[0]!, {}, "pt-BR");
    expect(read.titulo).toBe("Waiting for the client's reply");
    expect(read.detalhe).toMatch(/^se ele não responder até .+, o fluxo segue sem a resposta$/);
    expect(promptsToTemplate).toHaveLength(0);
  });

  it("A: the response arrives AFTER the empty job — the reactivity wakes up the node, the tick (without forcing clock) queues the 2nd job, and it sorts", async () => {
    const c = await scenario(GRAPH, true);
    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    await oneLittle();
    await leadResponde(c, "quero sim, me manda o link");
    await tick();

    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);
    expect((await enrollment(c.enrollmentId)).current_node_id).toBe("e_quer");
    expect(promptsToTemplate).toHaveLength(1);
    expect(promptsToTemplate[0]).toContain("quero sim, me manda o link");
    const classified = (await events(c.enrollmentId)).filter((e) => e.event_type === "ai_classified");
    expect(classified.map((e) => [e.node_id, e.payload])).toEqual([["c1", { class: "quer" }]]);
  });

  it("C: the lead responds and the AGENT responds before the classification job — the lead's response TO FLOW SENDING is classified", async () => {
    const c = await scenario(GRAPH, true);
    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    await oneLittle();
    await leadResponde(c, "quero sim, me manda o link");

    await message(c, "outbound", "Que ótimo! Já te mando o link.", 0);
    await tick();

    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);
    expect((await enrollment(c.enrollmentId)).current_node_id).toBe("e_quer");
    expect(promptsToTemplate).toHaveLength(1);
    expect(promptsToTemplate[0]).toContain("quero sim, me manda o link");
    expect(promptsToTemplate[0]).not.toContain("Que ótimo");
  });

  it("E: the response arrives between submission and the 1st entry in the classify — the 1st job already classifies", async () => {
    const c = await scenario(GRAPH, false);

    await oneLittle();
    await leadResponde(c, "quero sim");
    await tick();

    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);
    expect((await enrollment(c.enrollmentId)).current_node_id).toBe("e_quer");
    expect(promptsToTemplate).toHaveLength(1);
    expect(promptsToTemplate[0]).toContain("quero sim");
  });

  it("B: no response until the grace period expires — the tick is 'no response' with no model and no new job, and SAVES the outcome", async () => {
    const c = await scenario(GRAPH, true);
    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    await winNow(c.enrollmentId);
    await tick();

    expect((await enrollment(c.enrollmentId)).current_node_id).toBe("e_sem");
    const output = (await events(c.enrollmentId)).filter((e) => e.node_id === "c1" && e.event_type === "node_advanced");
    expect(output.map((e) => e.payload)).toEqual([{ next_node_id: "e_sem", class: "no_reply" }]);
    expect(descreveEvento(output[0]!, {}, "pt-BR").titulo).toBe("The client didn't reply within the time limit");
    expect(await jobsPending(c.enrollmentId)).toHaveLength(0);
    expect(promptsToTemplate).toHaveLength(0);
  });
});

describe("'Outcome of previous step' after leaving the class (#527)", () => {
  it("no response until grace period: the condition 'outcome was not \"don't want\"' reads no_reply and sends the lead to 'Try again'", async () => {
    const c = await scenario(GRAPH_OUTCOME, true);
    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    expect(await walkUntilEnd(c.enrollmentId)).toBe("e_sim");
    const evs = (await events(c.enrollmentId)).map((e) => [e.node_id, e.event_type, e.payload]);
    expect(evs).toContainEqual(["c1", "node_advanced", { next_node_id: "k1", class: "no_reply" }]);
    expect(evs).toContainEqual(["k1", "node_advanced", { next_node_id: "e_sim" }]);
  });

  it("control: the lead responds and the model classifies 'don't want' — the SAME condition sends it to 'Quit'", async () => {
    classOfDouble = "não quer";
    const c = await scenario(GRAPH_OUTCOME, true);
    await message(c, "inbound", "não quero, obrigado", 0);
    expect(await runJobsOfFlow(c.enrollmentId)).toBe(1);

    expect(await walkUntilEnd(c.enrollmentId)).toBe("e_nao");
    expect(promptsToTemplate).toHaveLength(1);
  });
});
