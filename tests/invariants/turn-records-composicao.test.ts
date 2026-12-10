import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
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

const ORG = "c0905062-0000-4000-8000-000000000001";
const CONTACT = "c0905062-0000-4000-8000-000000000002";
const SESSION = "c0905062-0000-4000-8000-000000000003";
const CONV = "c0905062-0000-4000-8000-000000000004";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

const usageOf = (entry: number) => ({
  inputTokens: { total: entry, noCache: entry, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
});
const send = (body: string, entry: number) => ({
  content: [
    { type: "tool-call" as const, toolCallId: `c-${Math.random()}`, toolName: "send_message", input: JSON.stringify({ body }) },
  ],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage: usageOf(entry),
  warnings: [],
});
const text = (t: string, entry: number) => ({
  content: [{ type: "text" as const, text: t }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: usageOf(entry),
  warnings: [],
});
const CLOSING = JSON.stringify({ commitments: [], objections: [], next_action: null, rolling_summary: "t" });

const SPEECHES = [
  "Oi! Já te ajudo.",
  "Claro, o plano anual sai mais em conta.",
  "Posso te mandar a tabela completa agora?",
  "Temos parcelamento em até doze vezes sem juros.",
  "Me conta de qual cidade você fala comigo.",
];
let speechOfTime = 0;


function template() {
  const script = [send(SPEECHES[speechOfTime++ % SPEECHES.length]!, 1000), text("ok", 1100)];
  let n = 0;
  return async () => script[n++] ?? text(CLOSING, 1);
}

async function seedMessage(body: string): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device',now(),now())`,
    [id, ORG, CONV, SESSION, CONTACT, body],
  );
  return id;
}

async function shift(): Promise<void> {


  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  const msg = await seedMessage("Quero saber o preço do plano anual");
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: CONV,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      inbound_message_id: msg,
      crm_event_id: crypto.randomUUID(),
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "composicao", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  let sent = 0;
  const handler = m.createInboundTurnHandler({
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
    },
    log: m.createLogger(),
    registry: m.createFakeRegistry(template() as never),
    channel: () =>
      ({
        channel: "captura",
        send: async () => {
          sent += 1;
          return { kind: "sent" as const, idempotencyKey: `k${sent}`, messageId: `m${sent}` };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING" }),
        capabilities: () => ({ freeform: true, media: true, audio: true }),
        costPerMessage: () => ({ currency: "BRL", cents: 0 }),
      }) as never,
    clock: () => new Date("2026-07-28T18:00:00Z"),
    sleep: async () => {},
  });
  await handler(claimed!, pool, { workerId: "composicao" });
  await m.queue.completeJob(pool, claimed!.id, "composicao");
}

interface rowOfShift {
  passos: number | null;
  entrada_do_primeiro_passo: number | null;
  input_tokens: number;
  chars_sistema: number | null;
  chars_ferramentas: number | null;
  chars_mensagens: number | null;
  partes_de_midia: number | null;
  prefixo_hash: string | null;
}

async function rowsOfShift(): Promise<rowOfShift[]> {
  const { rows } = await pool.query<rowOfShift>(
    `select passos, entrada_do_primeiro_passo, input_tokens, chars_sistema, chars_ferramentas,
            chars_mensagens, partes_de_midia, prefixo_hash
       from llm_calls where organization_id = $1 and purpose = 'agent_turn' order by created_at`,
    [ORG],
  );
  return rows;
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn")).createInboundTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'composicao-do-turno','Composição','Composição') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'composicao-do-turno-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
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
  for (const t of ["send_ledger", "llm_calls", "agent_turn_traces", "messages", "job_queue", "event_log", "conversations", "contacts"]) {
    await pool.query(`delete from ${t} where organization_id = $1`, [ORG]);
  }
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1,$2,'Cliente de teste','+5511900009062')`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false)`,
    [CONV, ORG, CONTACT, SESSION],
  );
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from event_log where organization_id = $1", [ORG]);
  await pool.end();
});

describe("the shift records what the order is made of", () => {
  it("the agent_turn line has steps, input of the 1st step and the sizes of each part", async () => {
    await seedMessage("Oi, tudo bem?");
    await shift();

    const rowsLocal = await rowsOfShift();

    expect(rowsLocal).toHaveLength(1);
    const row = rowsLocal[0];
    expect(row!.passos).toBe(2);
    expect(row!.entrada_do_primeiro_passo).toBe(1000);

    expect(row!.input_tokens).toBe(2100);
    expect(row!.chars_sistema).toBeGreaterThan(0);
    expect(row!.chars_ferramentas).toBeGreaterThan(0);
    expect(row!.chars_mensagens).toBeGreaterThan(0);
    expect(row!.partes_de_midia).toBe(0);
    expect(row!.prefixo_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the shift trace records the window that entered the opening, and no longer null", async () => {
    await seedMessage("Oi, tudo bem?");
    await shift();

    const { rows } = await pool.query<{ historico_mensagens: number | null }>(
      `select historico_mensagens from agent_turn_traces where organization_id = $1`,
      [ORG],
    );
    expect(rows).toHaveLength(1);

    expect(rows[0]!.historico_mensagens).toBe(2);
  });

  it("two shifts of the same agent, without prospecting, write the SAME prefix", async () => {
    await shift();
    await shift();

    const rowsLocal = await rowsOfShift();
    expect(rowsLocal).toHaveLength(2);
    expect(rowsLocal[0]!.prefixo_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rowsLocal[1]!.prefixo_hash).toBe(rowsLocal[0]!.prefixo_hash);
  });
});
