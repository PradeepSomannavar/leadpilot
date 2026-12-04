import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
import type * as AgentConfig from "@/lib/agent-engine/agent/agent-config";
import type * as Preview from "@/lib/agent-engine/agent/preview";
import { replyFixture } from "../support/autonomia-fixture";
import { seedGov } from "./gov-helpers";
import type * as Providers from "@/lib/agent-engine/edge/llm/providers";
import type * as Queue from "@/lib/agent-engine/queue/queue";
import type * as ObsLogger from "@/lib/agent-engine/obs/logger";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://placeholder.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "placeholder-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "placeholder-service";

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "b7b70000-0000-4000-8000-000000000001";
const CONTACT = "b7b70000-0000-4000-8000-000000000002";
const SESSION = "b7b70000-0000-4000-8000-000000000003";
const CONV = "b7b70000-0000-4000-8000-000000000004";

const SESSION_CASES = "b7b70000-0000-4000-8000-000000000005";
const AGENT_CASES = "b7b70000-0000-4000-8000-000000000006";
const VERSION_CASES = "b7b70000-0000-4000-8000-000000000007";
const CONV_CASES = "b7b70000-0000-4000-8000-000000000008";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  runAgentPreview: typeof InboundTurn.runAgentPreview;
  loadAgentVersionConfig: typeof AgentConfig.loadAgentVersionConfig;
  preview: typeof Preview;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const CHECKPOINT = JSON.stringify({
  commitments: [],
  objections: [],
  next_action: null,
  rolling_summary: "turno de teste",
});

const text = (t: string) => ({
  content: [{ type: "text" as const, text: t }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: USE,
  warnings: [],
});
const call = (toolName: string, input: Record<string, unknown>) => ({
  content: [
    { type: "tool-call" as const, toolCallId: `c-${crypto.randomUUID()}`, toolName, input: JSON.stringify(input) },
  ],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage: USE,
  warnings: [],
});
const sendEnd = (body: string) => call("send_message", { body, encerra_turno: true });

type Response = ReturnType<typeof text> | ReturnType<typeof call>;

let sent: string[] = [];
let callsWithTools = 0;

let fieldsOfSend: string[][] = [];

function template(script: Response[]) {
  return async (opts: { tools?: Array<{ name?: string; inputSchema?: unknown }> }) => {
    const tools = opts.tools ?? [];
    if (tools.length === 0) return text(CHECKPOINT);
    const send = tools.find((t) => t.name === "send_message");
    const props = (send?.inputSchema as { properties?: Record<string, unknown> } | undefined)?.properties;
    fieldsOfSend.push(Object.keys(props ?? {}));
    callsWithTools += 1;
    return script[callsWithTools - 1] ?? text("fim");
  };
}

type Modo = "off" | "observe" | "on";


async function shift(
  script: Response[],
  mode: Modo | undefined,
  where: { sessao: string; conversa: string } = { sessao: SESSION, conversa: CONV },
): Promise<string> {
  const msgId = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device', now())`,
    [msgId, ORG, where.conversa, where.sessao, CONTACT, "bom dia, qual o horário de vocês?"],
  );
  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: where.conversa,
      contact_id: CONTACT,
      channel_session_id: where.sessao,
      inbound_message_id: msgId,
      crm_event_id: crypto.randomUUID(),
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "parada", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  const handler = m.createInboundTurnHandler(deps(script, mode));
  try {
    await handler(claimed!, pool, { workerId: "parada" });
    await m.queue.completeJob(pool, claimed!.id, "parada");
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "parada", err);
    throw err;
  }
  return job.id;
}

function deps(script: Response[], mode: Modo | undefined): InboundTurn.InboundTurnDeps {
  return {
    crmCfg: { supabase: {} as never },
    llmCfg: { anthropicApiKey: "fake" } as never,
    knobs: {
      historyLimit: 10,
      maxContextTokens: 1000,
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

      followup: { minAheadMs: 60_000, maxAheadMs: 30 * 86_400_000, staggerWindowMs: 0 },
      ...(mode !== undefined ? { paradaAposEnvioFinal: mode } : {}),
    },
    log: m.createLogger(),
    registry: m.createFakeRegistry(template(script) as never),
    channel: () =>
      ({
        channel: "captura",
        send: async (i: { body: string }) => {
          sent.push(i.body);
          return { kind: "sent" as const, idempotencyKey: `k${sent.length}`, messageId: `m${sent.length}` };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING" }),
        capabilities: () => ({ freeform: true, media: true, audio: true }),
        costPerMessage: () => ({ currency: "BRL", cents: 0 }),
      }) as never,

    clock: () => new Date("2026-07-28T18:00:00Z"),
    sleep: async () => {},
  };
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn")).createInboundTurnHandler,
    runAgentPreview: (await import("@/lib/agent-engine/agent/inbound-turn")).runAgentPreview,
    loadAgentVersionConfig: (await import("@/lib/agent-engine/agent/agent-config")).loadAgentVersionConfig,
    preview: await import("@/lib/agent-engine/agent/preview"),
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'parada-apos-envio','Parada Após Envio','Parada Após Envio') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'parada-apos-envio-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'parada-apos-envio-casos-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION_CASES, ORG],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, 'Agente da parada com casos', 'system') on conflict (id) do nothing`,
    [AGENT_CASES, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, cases_enabled)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published', true)
     on conflict (id) do nothing`,
    [VERSION_CASES, ORG, AGENT_CASES, SESSION_CASES],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [VERSION_CASES, AGENT_CASES]);
  await pool.query(
    `with v as (
       insert into playbook_versions (organization_id, layer, content)
       select null, 'platform', E'## Identidade\nAssistente de teste.'
       where not exists (select 1 from playbook_pointers where organization_id is null and layer = 'platform')
       returning id)
     insert into playbook_pointers (organization_id, layer, version_id)
     select null, 'platform', id from v`,
  );
});

beforeEach(async () => {
  sent = [];
  callsWithTools = 0;
  fieldsOfSend = [];


  for (const table of [
    "messages",
    "send_ledger",
    "outbound_copies",
    "agent_inbox_items",
    "cron_jobs",
    "job_queue",
    "conversations",
    "contacts",
  ]) {
    await pool.query(`delete from ${table} where organization_id = $1`, [ORG]);
  }
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number, force_human)
     values ($1,$2,'Cliente da parada','+5511900000888', false)`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false)`,
    [CONV, ORG, CONTACT, SESSION],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("knob 'on' — the loop stops after the declared final send", () => {
  it("(i) marked neutral send: ONE call of the loop, and the turn closes normally", async () => {
    const jobId = await shift(
      [sendEnd("Funcionamos de segunda a sexta, das 9h às 18h (caso i)."), text("fim")],
      "on",
    );

    expect(callsWithTools, "o modelo foi chamado de novo só para encerrar").toBe(1);
    expect(sent).toHaveLength(1);
    expect(fieldsOfSend[0]).toContain("encerra_turno");


    const checkpoint = await pool.query<{ rolling_summary: string }>(
      "select rolling_summary from lead_checkpoints where job_id = $1",
      [jobId],
    );
    expect(checkpoint.rows.map((r) => r.rolling_summary)).toEqual(["turno de teste"]);
    const trace = await pool.query<{ status: string; messages_sent: number }>(
      "select status, messages_sent from agent_turn_traces where job_id = $1",
      [jobId],
    );
    expect(trace.rows).toEqual([{ status: "completed", messages_sent: 1 }]);
  });

  it("(iv) the mute shift correction uses the SAME stop", async () => {
    await shift(
      [
        text("Funcionamos de segunda a sexta."),
        sendEnd("Funcionamos de segunda a sexta, das 9h às 18h (caso iv)."),
        text("fim"),
      ],
      "on",
    );

    expect(sent).toHaveLength(1);
    expect(callsWithTools, "principal + correção, sem o passo de encerrar").toBe(2);
  });
});

describe("knob 'on' — the LATCH: sending that announces missing action does not stop the loop", () => {
  it("(ii) ⭐ 'I'm going to call someone from the team' marked as final: the passage HAPPENS", async () => {
    await shift(
      [
        sendEnd("Vou chamar alguém da equipe para te atender (caso ii)."),
        call("request_human_handoff", {
          motivo_codigo: "requested_human",
          por_que: "o cliente quer falar com uma pessoa",
        }),
        text("fim"),
      ],
      "on",
    );

    const { rows } = await pool.query<{ force_human: boolean }>(
      "select force_human from contacts where id = $1",
      [CONTACT],
    );
    expect(rows[0]!.force_human, "o cliente ouviu que vai falar com alguém e ninguém foi acionado").toBe(true);
    const inbox = await pool.query(
      "select 1 from agent_inbox_items where organization_id = $1 and kind = 'handoff'",
      [ORG],
    );
    expect(inbox.rows).toHaveLength(1);
    expect(callsWithTools).toBe(3);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Vou chamar alguém da equipe");
  });

  it("(ii-b) the promise in a PREVIOUS step, without a mark, also secure: the passage HAPPENS", async () => {


    await shift(
      [
        call("send_message", { body: "Vou chamar alguém da equipe para te atender (caso ii-b)." }),
        sendEnd("Enquanto isso, me conta o número do seu pedido?"),
        call("request_human_handoff", {
          motivo_codigo: "requested_human",
          por_que: "o cliente quer falar com uma pessoa",
        }),
        text("fim"),
      ],
      "on",
    );

    const { rows } = await pool.query<{ force_human: boolean }>(
      "select force_human from contacts where id = $1",
      [CONTACT],
    );
    expect(rows[0]!.force_human, "a promessa do passo 1 ficou sem a passagem").toBe(true);
    expect(callsWithTools).toBe(4);
    expect(sent).toHaveLength(2);
  });

  it("(iii) 'I'll call you tomorrow at 10am' marked as final: the follow-up is SCHEDULED", async () => {
    await shift(
      [
        sendEnd("Combinado, te chamo amanhã às 10h (caso iii)."),
        call("schedule_followup", {
          reason: "cliente pediu retorno amanhã",
          promised_at: "2026-07-29T13:00:00Z",
          promise: "chamar o cliente amanhã às 10h",
        }),
        text("fim"),
      ],
      "on",
    );

    const { rows } = await pool.query(
      `select 1 from cron_jobs where organization_id = $1 and contact_id = $2 and job_kind = 'followup_turn'`,
      [ORG, CONTACT],
    );
    expect(rows, "o cliente ouviu 'te chamo amanhã' e nenhum retorno foi marcado").toHaveLength(1);
    expect(sent, "a promessa antes do agendamento passou pela cadeia").toHaveLength(0);
    expect(callsWithTools).toBe(4);
  });

  it("(iii-b) ⭐ linked cases and a case ALREADY opened: only the lock causes the follow-up to be SCHEDULED", async () => {
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1,$2,$3,$4,'ai_handling',false)`,
      [CONV_CASES, ORG, CONTACT, SESSION_CASES],
    );
    await pool.query(
      `insert into agent_cases (organization_id, conversation_id, status, title, summary, blocker)
       values ($1,$2,'awaiting_human','Cobrança em dobro','cliente cobrado duas vezes','estorno é da equipe')`,
      [ORG, CONV_CASES],
    );
    await shift(
      [
        sendEnd("Combinado, te chamo amanhã às 10h (caso iii-b)."),
        call("schedule_followup", {
          reason: "cliente pediu retorno amanhã",
          promised_at: "2026-07-29T13:00:00Z",
          promise: "chamar o cliente amanhã às 10h",
        }),
        text("fim"),
      ],
      "on",
      { sessao: SESSION_CASES, conversa: CONV_CASES },
    );

    const { rows } = await pool.query(
      `select 1 from cron_jobs where organization_id = $1 and contact_id = $2 and job_kind = 'followup_turn'`,
      [ORG, CONTACT],
    );
    expect(rows, "o cliente ouviu 'te chamo amanhã' e nenhum retorno foi marcado").toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(callsWithTools).toBe(3);
  });
});

describe("'observe' knob — exposes and records, without stopping", () => {
  it("(v) the marked shipment does not stop the loop and the dash keeps the mark", async () => {
    const jobId = await shift(
      [sendEnd("Funcionamos de segunda a sexta, das 9h às 18h (caso v)."), text("fim")],
      "observe",
    );

    expect(callsWithTools).toBe(2);
    expect(fieldsOfSend[0]).toContain("encerra_turno");
    const { rows } = await pool.query<{ ferramentas: Array<Record<string, unknown>> }>(
      "select ferramentas from agent_turn_traces where job_id = $1",
      [jobId],
    );
    expect(rows[0]?.ferramentas[0]).toMatchObject({ nome: "send_message", estado: "ok", encerra_turno: true });
  });
});

describe("GUARD — outside of production inbound_turn the 'on' does not reach", () => {
  it("preview (sandbox) with 'on': the schema does not gain end_turn and the loop does not stop", async () => {
    seedGov();
    const f = await replyFixture(pool);
    const agent = await m.loadAgentVersionConfig(pool, f.org, f.agent, f.version);
    if (agent === null) throw new Error("a fixture não publicou o agente");
    await m.runAgentPreview(deps([sendEnd("Funcionamos de segunda a sexta (prévia)."), text("fim")], "on"), pool, {
      kind: "sandbox",
      organizationId: f.org,
      runId: crypto.randomUUID(),
      agent,
      contactId: null,
      channelId: f.channel,
      context: m.preview.scenarioContext([
        { direction: "inbound", body: "Qual o horário?", sent_at: "2026-07-28T17:59:00Z" },
      ]),
      result: m.preview.newPreviewResult(),
    });

    expect(fieldsOfSend[0]).toEqual(expect.arrayContaining(["body"]));
    expect(fieldsOfSend[0]).not.toContain("encerra_turno");
    expect(callsWithTools).toBe(2);
  });
});

describe("GUARD — with the knob 'off' (the env default) or absent, nothing changes", () => {
  it.each<[string, Modo | undefined]>([
    ["'off'", "off"],
    ["ausente", undefined],
  ])(
    "knob %s: the send_message schema does not have termina_turno, the loop does not stop and the dash does not gain the key",
    async (label, mode) => {

      const jobId = await shift(
        [sendEnd("Funcionamos de segunda a sexta, das 9h às 18h (guarda)."), text("fim")],
        mode,
      );

      expect(fieldsOfSend[0]).toEqual(expect.arrayContaining(["body"]));
      expect(fieldsOfSend[0]).not.toContain("encerra_turno");
      expect(callsWithTools).toBe(2);
      expect(sent).toHaveLength(1);
      const { rows } = await pool.query<{ ferramentas: Array<Record<string, unknown>> }>(
        "select ferramentas from agent_turn_traces where job_id = $1",
        [jobId],
      );
      expect(rows[0]?.ferramentas[0]).toEqual(expect.objectContaining({ nome: "send_message", estado: "ok" }));
      expect(rows[0]?.ferramentas[0]).not.toHaveProperty("encerra_turno");
    },
  );
});
