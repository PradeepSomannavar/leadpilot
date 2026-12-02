import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createFollowupTurnHandler, type FollowupTurnDeps } from "@/lib/agent-engine/agent/followup-turn";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import type { Logger } from "@/lib/agent-engine/obs/logger";
import { claimOfJob } from "@/lib/agent-engine/queue/claim";
import { claimJobs, completeJob, type JobRow } from "@/lib/agent-engine/queue/queue";
import { runFollowupTick, type FollowupJobRequest, type TickDeps } from "@/lib/followup/engine";
import { flowGraphSchema, type FlowGraph } from "@/lib/followup/graph-schema";
import { completeTurnForEnrollment, createPgAdminClient } from "@/lib/followup/turn-bridge";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";

import { criarOrigemDeFollowup } from "./followup-service-origin";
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

const WORKER = "jev-followup";
const ADMIN = "aaaaaaaa-0441-4000-8000-000000000001";
const GRACE_MS = 24 * 60 * 60 * 1000;
const SEND = "Oi! Posso te mandar o link do plano?";
const RESPONSE = "quero sim, me liga no 11 98765-4321";
const log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const ENABLED = { jev: { ligado: true, aceite: { em: "2026-09-01T12:00:00.000Z", por: ADMIN } } };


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
      config: {
        classes: ["quer", "não quer"],
        grace_timeout_ms: GRACE_MS,
        target: "last_reply",
        hint: "Quem pede o link quer.",
      },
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



let saidaOfIa = JSON.stringify({ class: "quer" });
const registry = createFakeRegistry((async () => ({
  content: [{ type: "text" as const, text: saidaOfIa }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  },
  warnings: [],
})) as never);



interface Order {
  state: unknown;
  questions: Record<string, { type: string; instructions: string; criteria: Record<string, unknown> }>;
}

function jevDouble(...choices: string[]) {
  const requests: Order[] = [];
  return {
    pedidos: requests,
    deps: {
      buscarChave: async () => "tsk_duble_do_teste",
      baseUrl: "https://jev.duble.test",
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        requests.push(JSON.parse(String(init?.body)) as Order);
        const choice = choices[Math.min(requests.length, choices.length) - 1]!;
        return new Response(
          JSON.stringify({
            model: "jev-1.13.0",
            answers: {
              followup: { type: "choice", choice: choice, probabilities: { [choice]: 0.88 }, confidence: 0.77 },
            },
            usage: { input_tokens: 240, output_tokens: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    },
  };
}

type DepsOfJev = ReturnType<typeof jevDouble>["deps"];


function handlerWith(jev: DepsOfJev, opts: { concluirFalha?: boolean } = {}) {
  const deps: FollowupTurnDeps = {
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
    jev,
    completeFollowupTurn: async (p, { organizationId, enrollmentId, nodeId, jobId, jobClaim, result }) => {

      if (opts.concluirFalha) throw new Error("conexão caiu ao concluir o passo");
      await completeTurnForEnrollment(createPgAdminClient(p), organizationId, enrollmentId, nodeId, result, undefined, jobId, jobClaim);
    },
  };
  return createFollowupTurnHandler(deps);
}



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

async function inCurrent(id: string): Promise<{ current_node_id: string; status: string }> {
  const { rows } = await pool.query(`select current_node_id, status from followup_enrollments where id = $1`, [id]);
  return rows[0];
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

async function reivindicar(jobId: string): Promise<JobRow> {
  const [job] = await claimJobs(pool, { workerId: WORKER, maxConcurrency: 5, batchSize: 1 });
  expect(job?.id, "o claim do worker pegou outro job").toBe(jobId);
  return job!;
}


async function jobOfSort(c: Scenario): Promise<JobRow> {
  const [pending] = await jobsPending(c.enrollmentId);
  expect(pending?.payload).toMatchObject({ node_id: "c1", purpose: "classify", classes: ["quer", "não quer"] });
  return reivindicar(pending!.id);
}


async function message(
  c: Omit<Scenario, "enrollmentId">,
  direction: "inbound" | "outbound",
  text: string | null,
  agoSeconds: number,
  average?: { tipo: string; derivado: string },
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, media_url, media_derived_text)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() - make_interval(secs => $11), $12, $13)`,
    [
      id,
      c.org,
      c.conversa,
      c.sessao,
      c.contato,
      average?.tipo ?? "text",
      direction,
      direction === "inbound" ? "delivered" : "sent",
      text,
      direction === "inbound" ? "external_device" : "ai",
      agoSeconds,
      average ? "https://midia.duble.test/audio.ogg" : null,
      average?.derivado ?? null,
    ],
  );
  return id;
}

interface Scenario {
  org: string;
  contato: string;
  conversa: string;
  sessao: string;
  enrollmentId: string;
}

async function scenarioUntilSort(settings: unknown): Promise<Scenario> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, settings) values ($1, $2, 'Jev Followup', 'Jev Followup', $3)`,
    [org, `jev-followup-${org}`, JSON.stringify(settings)],
  );
  const { rows: ct } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name, phone_number) values ($1, 'Lead', '+5511900000441') returning id`,
    [org],
  );
  const contact = ct[0]!.id;
  const origin = await criarOrigemDeFollowup(pool, org, contact);
  const { rows: cv } = await pool.query<{ channel_session_id: string }>(
    `select channel_session_id from conversations where id = $1`,
    [origin.conversation_id],
  );
  await pool.query(`update conversations set service_started_at = now() - interval '1 hour' where id = $1`, [
    origin.conversation_id,
  ]);
  const partial = { org, contato: contact, conversa: origin.conversation_id, sessao: cv[0]!.channel_session_id };
  await message(partial, "inbound", "oi, queria saber do plano", 50 * 60);
  const boundary = await criarOrigemDeFollowup(pool, org, contact);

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
  await winNow(c.enrollmentId);
  await tick();
  const [send] = await jobsPending(c.enrollmentId);
  const job = await reivindicar(send!.id);
  await message(c, "outbound", SEND, 60);
  await completeTurnForEnrollment(createPgAdminClient(pool), org, c.enrollmentId, "a1", { kind: "sent" }, undefined, job.id, claimOfJob(job));
  await completeJob(pool, job.id, WORKER);
  expect((await inCurrent(c.enrollmentId)).current_node_id).toBe("c1");

  await winNow(c.enrollmentId);
  await tick();
  return c;
}

async function observations(org: string) {
  const { rows } = await pool.query(
    `select tarefa, estado, conversation_id, message_id, job_id, rotulo_jev, rotulo_atual, concordou,
            probabilidade_jev::float8 as probabilidade_jev, modelo
       from jev_observacoes where organization_id = $1`,
    [org],
  );
  return rows;
}

async function callsOfJev(org: string) {
  const { rows } = await pool.query(
    `select purpose, provider, model, status, origem_da_escolha, job_id, contact_id, input_tokens,
            cost_cents::float8 as cost_cents
       from llm_calls where organization_id = $1 and provider = 'typesafe'`,
    [org],
  );
  return rows;
}


async function wait<T>(read: () => Promise<T[]>, n: number): Promise<T[]> {
  await vi.waitFor(async () => expect(await read()).toHaveLength(n), { timeout: 5_000, interval: 50 });
  return read();
}


const assentar = () => new Promise((r) => setTimeout(r, 300));

beforeEach(async () => {
  await isolarFixtureDeFollowup(pool);
  await pool.query(`delete from job_queue where kind = 'followup_turn'`);
  saidaOfIa = JSON.stringify({ class: "quer" });
});

describe("the graph and card reading", () => {
  it("the graph passes the schema and the production publish validator", () => {
    flowGraphSchema.parse(GRAPH);
    expect(validateFlowForPublish(GRAPH)).toEqual({ ok: true });
  });

  it("the FK that the card route names to embed the active version exists with that name", async () => {
    const { rows } = await pool.query(
      `select conrelid::regclass::text as tabela, confrelid::regclass::text as alvo
         from pg_constraint where conname = 'followup_flow_pointers_active_version_id_fkey'`,
    );
    expect(rows).toEqual([{ tabela: "followup_flow_pointers", alvo: "followup_flow_versions" }]);
  });
});

describe("Jev in the 'Classify (IA)' step, through the follow-up path", () => {
  it("(a)+(b) observing: the flow follows the usual AI output with Jev disagreeing, and the pair is recorded with the right answer", async () => {
    const c = await scenarioUntilSort(ENABLED);
    const response = await message(c, "inbound", RESPONSE, 0);
    const jev = jevDouble("não quer");
    const job = await jobOfSort(c);

    await handlerWith(jev.deps)(job, pool, { workerId: WORKER });
    await completeJob(pool, job.id, WORKER);


    expect(await inCurrent(c.enrollmentId)).toMatchObject({ current_node_id: "e_quer" });


    expect(jev.pedidos).toHaveLength(1);
    const request = jev.pedidos[0]!;
    expect(Object.keys(request.questions)).toEqual(["followup"]);
    expect(Object.keys(request.questions.followup!.criteria)).toEqual(["quer", "não quer"]);
    expect(request.questions.followup!.instructions).toContain("Quem pede o link quer.");
    expect(String(request.state)).toContain("quero sim");
    expect(String(request.state)).not.toContain("98765-4321");
    expect(String(request.state)).not.toContain("queria saber do plano");


    expect(await wait(() => observations(c.org), 1)).toEqual([
      {
        tarefa: "followup",
        estado: "observando",
        conversation_id: c.conversa,
        message_id: response,
        job_id: job.id,
        rotulo_jev: "não quer",
        rotulo_atual: "quer",
        concordou: false,
        probabilidade_jev: 0.88,
        modelo: "jev-1.13.0",
      },
    ]);
    const [cost] = await wait(() => callsOfJev(c.org), 1);
    expect(cost).toMatchObject({
      purpose: "followup_classify",
      model: "typesafe/jev-1.13.0",
      status: "ok",
      origem_da_escolha: "jev_observacao",
      job_id: job.id,
      contact_id: c.contato,
      input_tokens: 240,
    });
    expect(cost!.cost_cents).toBeGreaterThan(0);
  });

  it("agreeing, the pair says they agreed", async () => {
    const c = await scenarioUntilSort(ENABLED);
    await message(c, "inbound", RESPONSE, 0);
    const job = await jobOfSort(c);
    await handlerWith(jevDouble("quer").deps)(job, pool, { workerId: WORKER });
    const [obs] = await wait(() => observations(c.org), 1);
    expect(obs).toMatchObject({ rotulo_jev: "quer", rotulo_atual: "quer", concordou: true });
  });

  it("(c) the retry of the SAME job does not count double — Jev's first answer stays, and the cost of the second goes in", async () => {
    const c = await scenarioUntilSort(ENABLED);
    await message(c, "inbound", RESPONSE, 0);
    const job = await jobOfSort(c);
    const jev = jevDouble("não quer", "quer");


    await expect(handlerWith(jev.deps, { concluirFalha: true })(job, pool, { workerId: WORKER })).rejects.toThrow(
      /conexão caiu/,
    );
    await wait(() => observations(c.org), 1);
    await handlerWith(jev.deps)(job, pool, { workerId: WORKER });
    await completeJob(pool, job.id, WORKER);

    expect(jev.pedidos).toHaveLength(2);
    await wait(() => callsOfJev(c.org), 2);
    expect(await observations(c.org)).toEqual([
      expect.objectContaining({ job_id: job.id, rotulo_jev: "não quer", rotulo_atual: "quer" }),
    ]);
    expect(await inCurrent(c.enrollmentId)).toMatchObject({ current_node_id: "e_quer" });
  });

  it("the usual AI fails on the 1st attempt: the pair runs out of it, and the retry completes it without duplicating", async () => {
    const c = await scenarioUntilSort(ENABLED);
    await message(c, "inbound", RESPONSE, 0);
    const job = await jobOfSort(c);
    const jev = jevDouble("não quer", "quer");

    saidaOfIa = "não sei classificar";
    await expect(handlerWith(jev.deps)(job, pool, { workerId: WORKER })).rejects.toThrow(/sem classe reconhecível/);
    expect(await wait(() => observations(c.org), 1)).toEqual([
      expect.objectContaining({ rotulo_jev: "não quer", rotulo_atual: null, concordou: null }),
    ]);

    expect(await inCurrent(c.enrollmentId)).toMatchObject({ current_node_id: "c1" });

    saidaOfIa = JSON.stringify({ class: "quer" });
    await handlerWith(jev.deps)(job, pool, { workerId: WORKER });
    await completeJob(pool, job.id, WORKER);
    await wait(() => callsOfJev(c.org), 2);
    await vi.waitFor(
      async () =>
        expect(await observations(c.org)).toEqual([
          expect.objectContaining({ rotulo_jev: "não quer", rotulo_atual: "quer", concordou: false }),
        ]),
      { timeout: 5_000, interval: 50 },
    );
  });

  it.each([
    ["o Jev desligado na empresa", {}],
    ["só a tarefa pausada", { jev: { ...ENABLED.jev, tarefas: { followup: { estado: "desligada" } } } }],
  ])("(d) %s: nothing goes out to the supplier, nothing is recorded, and the flow continues through the usual AI", async (caseValue, settings) => {
    const c = await scenarioUntilSort(settings);
    await message(c, "inbound", RESPONSE, 0);
    const jev = jevDouble("não quer");
    const job = await jobOfSort(c);
    await handlerWith(jev.deps)(job, pool, { workerId: WORKER });
    await completeJob(pool, job.id, WORKER);
    await assentar();
    expect(jev.pedidos).toEqual([]);
    expect(await observations(c.org)).toEqual([]);
    expect(await callsOfJev(c.org)).toEqual([]);
    expect(await inCurrent(c.enrollmentId)).toMatchObject({ current_node_id: "e_quer" });
  });

  it("(e) no response to send (awaiting_reply): Jev is not asked", async () => {
    const c = await scenarioUntilSort(ENABLED);
    const jev = jevDouble("não quer");
    const job = await jobOfSort(c);
    await handlerWith(jev.deps)(job, pool, { workerId: WORKER });
    await completeJob(pool, job.id, WORKER);
    await assentar();
    expect(jev.pedidos).toEqual([]);
    expect(await observations(c.org)).toEqual([]);
    expect(await inCurrent(c.enrollmentId)).toMatchObject({ current_node_id: "c1", status: "waiting_reply" });
  });

  it("(f) the answer is a transcribed audio: the usual AI classifies, and Jev is not asked", async () => {
    const c = await scenarioUntilSort(ENABLED);
    await message(c, "inbound", null, 0, { tipo: "audio", derivado: "quero sim, pode mandar o link" });
    const jev = jevDouble("não quer");
    const job = await jobOfSort(c);
    await handlerWith(jev.deps)(job, pool, { workerId: WORKER });
    await completeJob(pool, job.id, WORKER);
    await assentar();
    expect(jev.pedidos).toEqual([]);
    expect(await observations(c.org)).toEqual([]);
    expect(await callsOfJev(c.org)).toEqual([]);

    expect(await inCurrent(c.enrollmentId)).toMatchObject({ current_node_id: "e_quer" });
  });
});
