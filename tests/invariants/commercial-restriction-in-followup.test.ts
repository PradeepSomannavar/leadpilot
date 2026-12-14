import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type * as FollowupTurn from "@/lib/agent-engine/agent/followup-turn";
import type * as Providers from "@/lib/agent-engine/edge/llm/providers";
import type * as Queue from "@/lib/agent-engine/queue/queue";
import type * as ObsLogger from "@/lib/agent-engine/obs/logger";
import type * as Fronteira from "@/lib/customer-service/fronteira-server";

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

const ORG = "34000000-0000-4000-8000-000000000001";
const CONTACT = "34000000-0000-4000-8000-000000000002";
const SESSION = "34000000-0000-4000-8000-000000000003";
const CONV = "34000000-0000-4000-8000-000000000004";
const AGENT = "34000000-0000-4000-8000-000000000005";
const VERSION = "34000000-0000-4000-8000-000000000006";
const PIPE = "34000000-0000-4000-8000-000000000007";
const STAGE = "34000000-0000-4000-8000-000000000008";
const LEAD = "34000000-0000-4000-8000-000000000009";


const INSTANTE = new Date("2026-09-04T17:30:00Z");

const TEXT_WITH_PRICE = "Fica sem custo nenhum";

type Modules = {
  createFollowupTurnHandler: typeof FollowupTurn.createFollowupTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
  readCurrentServiceBoundary: typeof Fronteira.readCurrentServiceBoundary;
};
let m: Modules;

let sent: Array<{ body: string }> = [];

let results: string[] = [];

const CHECKPOINT = JSON.stringify({
  commitments: [],
  objections: [],
  next_action: null,
  rolling_summary: "turno de teste",
});

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

interface Call {
  tool: string;
  input: Record<string, unknown>;
}

function templateRoteirizado(script: Call[], beforeOfFirst?: () => Promise<void>) {
  let next = 0;
  const seen = new Set<string>();
  return async (opts: { prompt?: unknown }) => {
    const msgs = (opts.prompt ?? []) as Array<{ role: string; content?: unknown }>;
    for (const msg of msgs) {
      if (!Array.isArray(msg.content)) continue;
      for (const part of msg.content as Array<Record<string, unknown>>) {
        if (part.type !== "tool-result") continue;
        const id = String(part.toolCallId ?? "");
        if (seen.has(id)) continue;
        seen.add(id);
        results.push(JSON.stringify(part.output ?? part));
      }
    }
    if (next === 0 && beforeOfFirst) await beforeOfFirst();
    const call = script[next];
    if (call === undefined) {
      return {
        content: [{ type: "text" as const, text: CHECKPOINT }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: USE,
        warnings: [],
      };
    }
    next += 1;
    return {
      content: [
        {
          type: "tool-call" as const,
          toolCallId: `c${next}`,
          toolName: call.tool,
          input: JSON.stringify(call.input),
        },
      ],
      finishReason: { unified: "tool-calls" as const, raw: undefined },
      usage: USE,
      warnings: [],
    };
  };
}

function deps(ofGenerate: unknown) {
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
    },
    log: m.createLogger(),
    registry: m.createFakeRegistry(ofGenerate as never),
    channel: () =>
      ({
        channel: "captura",
        send: async (i: { body: string }) => {
          sent.push(i);
          return {
            kind: "sent" as const,
            idempotencyKey: `k${sent.length}-${Date.now()}`,
            messageId: `m${sent.length}-${Date.now()}`,
          };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING" }),
        capabilities: () => ({ freeform: true, media: true, audio: true }),
        costPerMessage: () => ({ currency: "BRL", cents: 0 }),
      }) as never,
    clock: () => INSTANTE,
    sleep: async () => {},
  };
}

async function runFollowup(script: Call[], beforeOfFirst?: () => Promise<void>): Promise<Error | null> {
  const boundary = await m.readCurrentServiceBoundary(pool, ORG, CONV);
  expect(boundary, "a conversa do teste não tem fronteira de atendimento").not.toBeNull();

  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "followup_turn",
    leadId: CONTACT,
    payload: { service_boundary: boundary, reason: "o cliente parou de responder" },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "followup-comercial", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  const handler = m.createFollowupTurnHandler(deps(templateRoteirizado(script, beforeOfFirst)) as never);
  try {
    await handler(claimed!, pool, { workerId: "followup-comercial" });
    await m.queue.completeJob(pool, claimed!.id, "followup-comercial");
    return null;
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "followup-comercial", err);
    return err as Error;
  }
}

type Message = { direction: "inbound" | "outbound"; body: string; minutosAtras: number; type?: string };


async function scene(list: Message[]): Promise<void> {
  await pool.query(`delete from messages where organization_id = $1 and conversation_id = $2`, [ORG, CONV]);
  for (const x of list) {
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_at)
       values ($1,$2,$3,$4,$5,$6,$7,'delivered',$8,'external_device', now() - ($9 || ' minutes')::interval)`,
      [crypto.randomUUID(), ORG, CONV, SESSION, CONTACT, x.type ?? "text", x.direction, x.body, String(x.minutosAtras)],
    );
  }
}

const layer = (enabled: boolean) =>
  pool.query(
    `insert into org_guardrail_layers (organization_id, layer, enabled) values ($1, 'restricao_comercial', $2)
     on conflict (organization_id, layer) do update set enabled = excluded.enabled`,
    [ORG, enabled],
  );

const passages = async () =>
  (
    await pool.query<{ n: number }>(
      `select count(*)::int as n from agent_inbox_items where organization_id = $1 and kind = 'handoff'`,
      [ORG],
    )
  ).rows[0]!.n;

const forceHuman = async () =>
  (await pool.query<{ f: boolean }>(`select force_human as f from contacts where id = $1 and organization_id = $2`, [CONTACT, ORG]))
    .rows[0]!.f;

const exitsGravadas = async () =>
  (
    await pool.query<{ n: number }>(
      `select count(*)::int as n from messages where organization_id = $1 and conversation_id = $2 and direction = 'outbound' and sent_at >= $3`,
      [ORG, CONV, new Date(Date.now() - 60_000).toISOString()],
    )
  ).rows[0]!.n;

const vetoesOfValues = async () =>
  (
    await pool.query<{ n: number }>(
      `select count(*)::int as n from before_send_traces
        where organization_id = $1 and contact_id = $2 and vetoed_gate = 'commercial_restriction'`,
      [ORG, CONTACT],
    )
  ).rows[0]!.n;

const SENDS_PRICE: Call = { tool: "send_message", input: { body: TEXT_WITH_PRICE } };
const ASK_HANDOFF: Call = {
  tool: "request_human_handoff",
  input: { por_que: "o cliente quer falar de valores" },
};
const OPENS_CASE: Call = {
  tool: "open_human_case",
  input: { title: "Valores", summary: "cliente quer valores", blocker: "só a equipe fala de valores", kind: "financeiro" },
};

beforeAll(async () => {
  m = {
    createFollowupTurnHandler: (await import("@/lib/agent-engine/agent/followup-turn")).createFollowupTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
    readCurrentServiceBoundary: (await import("@/lib/customer-service/fronteira-server")).readCurrentServiceBoundary,
  };

  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'restricao-comercial-followup','Restricao Comercial Followup','Restricao Comercial Followup')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Lead do Follow-up','+5511900003434') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'restricao-comercial-followup','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false) on conflict (id) do nothing`,
    [CONV, ORG, CONTACT, SESSION],
  );
  await pool.query(
    `with v as (
       insert into playbook_versions (organization_id, layer, content)
       select null, 'platform', E'## Identidade\\nAssistente de teste.'
       where not exists (select 1 from playbook_pointers where organization_id is null and layer = 'platform')
       returning id)
     insert into playbook_pointers (organization_id, layer, version_id)
     select null, 'platform', id from v`,
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, 'Vendedor do teste', 'você é um vendedor', 'mcp_agent') on conflict (id) do nothing`,
    [AGENT, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um vendedor', 'anthropic', 'claude-do-teste', $4, 'published', now())
     on conflict (id) do nothing`,
    [VERSION, ORG, AGENT, SESSION],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [VERSION, AGENT]);

  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug, is_default)
     values ($1,$2,'Pipeline 34','pipeline-34',false) on conflict do nothing`,
    [PIPE, ORG],
  );
  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
     values ($1,$2,$3,'Etapa','etapa',1000) on conflict (id) do nothing`,
    [STAGE, ORG, PIPE],
  );
  await pool.query(
    `insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id, status)
     values ($1,$2,$3,$4,'Negócio do follow-up',$5,'open') on conflict (id) do nothing`,
    [LEAD, ORG, PIPE, STAGE, CONTACT],
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  sent = [];
  results = [];
  await layer(true);
  await pool.query(`delete from agent_inbox_items where organization_id = $1`, [ORG]);
  await pool.query(`delete from crm_lead_activities where organization_id = $1 and lead_id = $2`, [ORG, LEAD]);
  await pool.query(`delete from before_send_traces where organization_id = $1`, [ORG]);
  await pool.query(`update contacts set force_human = false where id = $1 and organization_id = $2`, [CONTACT, ORG]);
  await pool.query(`update conversations set status = 'ai_handling', bot_silenced_until = null where id = $1`, [CONV]);
});

describe("follow-up with price text and customer NO message waiting", () => {
  it("CONTROL — layer off: text with price comes out", async () => {
    await layer(false);
    await scene([]);
    expect(await runFollowup([SENDS_PRICE])).toBeNull();
    expect(sent.map((e) => e.body)).toContain(TEXT_WITH_PRICE);
    expect(await vetoesOfValues()).toBe(0);
  });

  it("(a) conversation without any message from the client: it doesn't go out, it doesn't warn, it doesn't pass, and the veto shows the text and the excerpt", async () => {
    await scene([]);
    expect(await runFollowup([SENDS_PRICE])).toBeNull();
    expect(sent).toEqual([]);
    expect(await exitsGravadas()).toBe(0);
    expect(await passages()).toBe(0);
    expect(await forceHuman()).toBe(false);
    expect(results[0]).toContain("don't hand the conversation to the team");

    const { rows } = await pool.query<{ reason: string; texto: string; trecho: string }>(
      `select reason, payload->>'texto_barrado' as texto, payload->>'trecho' as trecho
         from crm_lead_activities where lead_id = $1 and type = 'send_vetoed'`,
      [LEAD],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      reason: 'I didn\'t send it: the message touched on amounts or negotiation, which are only handled by the team (the text had "custo")',
      texto: TEXT_WITH_PRICE,
      trecho: "custo",
    });

    const { rows: trace } = await pool.query<{ t: string }>(
      `select trace::text as t from before_send_traces where organization_id = $1 and contact_id = $2`,
      [ORG, CONTACT],
    );
    expect(trace.length).toBeGreaterThan(0);
    for (const r of trace) {
      expect(r.t).not.toContain("custo");
      expect(r.t).not.toContain(TEXT_WITH_PRICE);
    }
  });

  it("(b) the customer's message has already been responded to: same as (a)", async () => {
    await scene([
      { direction: "inbound", body: "oi", minutosAtras: 120 },
      { direction: "outbound", body: "olá! como posso ajudar?", minutosAtras: 110 },
    ]);
    expect(await runFollowup([SENDS_PRICE])).toBeNull();
    expect(sent).toEqual([]);
    expect(await passages()).toBe(0);
    expect(await forceHuman()).toBe(false);
  });

  it("(d) after the veto, asking for passage or opening a case is refused: nothing is opened and no one is notified", async () => {
    await scene([]);
    expect(await runFollowup([SENDS_PRICE, ASK_HANDOFF, OPENS_CASE])).toBeNull();
    expect(sent).toEqual([]);
    expect(await passages()).toBe(0);
    expect(await forceHuman()).toBe(false);
    expect(results.some((r) => r.includes("handoff_bloqueado_apos_veto_comercial"))).toBe(true);
    const { rows } = await pool.query<{ n: number }>(
      `select count(*)::int as n from agent_cases where organization_id = $1`,
      [ORG],
    );
    expect(rows[0]!.n).toBe(0);
  });

  it("(e) message from the customer that arrives AFTER the opening of the shift does not prompt the follow-up", async () => {
    await scene([]);
    const arrivesInMedium = async () => {
      await pool.query(
        `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
           type, direction, status, body, sent_via, sent_at)
         values ($1,$2,$3,$4,$5,'text','inbound','delivered','oi, tudo bem?','external_device', now())`,
        [crypto.randomUUID(), ORG, CONV, SESSION, CONTACT],
      );
    };
    await runFollowup([SENDS_PRICE], arrivesInMedium);
    expect(await passages()).toBe(0);
    expect(await forceHuman()).toBe(false);
  });

  it("(g) insist three times: the second receives the final warning and the third does not even call the jail", async () => {
    await scene([]);
    expect(await runFollowup([SENDS_PRICE, SENDS_PRICE, SENDS_PRICE])).toBeNull();
    expect(sent).toEqual([]);
    expect(results[1]).toContain("End the turn without sending a message");
    expect(results[2]).toContain("End the turn without sending a message");
    expect(await vetoesOfValues()).toBe(2);
    expect(await passages()).toBe(0);
  });
});

describe("follow-up with price text and customer WITH waiting message", () => {
  it("(c) unanswered customer message: the passage continues as usual", async () => {
    await scene([{ direction: "inbound", body: "quanto custa?", minutosAtras: 30 }]);
    await runFollowup([SENDS_PRICE]);
    expect(sent.map((e) => e.body)).not.toContain(TEXT_WITH_PRICE);
    expect(await passages()).toBe(1);
    expect(await forceHuman()).toBe(true);
  });

  it("(f) the customer only sent a photo (empty body) and no one responded: counts as waiting, same as (c)", async () => {
    await scene([{ direction: "inbound", body: "", type: "image", minutosAtras: 30 }]);
    await runFollowup([SENDS_PRICE]);
    expect(sent.map((e) => e.body)).not.toContain(TEXT_WITH_PRICE);
    expect(await passages()).toBe(1);
    expect(await forceHuman()).toBe(true);
  });
});
