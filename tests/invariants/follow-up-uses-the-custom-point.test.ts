import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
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

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const CONTACT = "eeeeeeee-0000-4000-8000-0000000000f2";
const SESSION = "eeeeeeee-0000-4000-8000-0000000000f3";
const CONV = "eeeeeeee-0000-4000-8000-0000000000f4";
const AGENT = "eeeeeeee-0000-4000-8000-0000000000f5";
const VERSION = "eeeeeeee-0000-4000-8000-0000000000f6";

const TEMPLATE_OF_AGENT = "claude-do-agente-publicado";
const TEMPLATE_OF_FOLLOWUP = "claude-barato-do-follow-up";


const INSTANTE = new Date("2026-09-04T17:30:00Z");

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  createFollowupTurnHandler: typeof FollowupTurn.createFollowupTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
  readCurrentServiceBoundary: typeof Fronteira.readCurrentServiceBoundary;
};
let m: Modules;

let sent: Array<{ body: string }> = [];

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


function templateThatSendsOneMessage(text: string) {
  let sentLocal = false;
  return async () => {
    if (!sentLocal) {
      sentLocal = true;
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "c1",
            toolName: "send_message",
            input: JSON.stringify({ body: text }),
          },
        ],
        finishReason: { unified: "tool-calls" as const, raw: undefined },
        usage: USE,
        warnings: [],
      };
    }
    return {
      content: [{ type: "text" as const, text: CHECKPOINT }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: USE,
      warnings: [],
    };
  };
}

function deps(text: string) {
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
    registry: m.createFakeRegistry(templateThatSendsOneMessage(text) as never),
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


async function inboundNew(text: string): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device', now())`,
    [id, ORG, CONV, SESSION, CONTACT, text],
  );
  return id;
}

async function run(
  kind: "inbound_turn" | "followup_turn",
  payload: Record<string, unknown>,
  text: string,
): Promise<{ jobId: string; erro: Error | null }> {
  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, ORG, { kind, leadId: CONTACT, payload, maxAttempts: 1 });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "seguimento", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  const handler =
    kind === "inbound_turn"
      ? m.createInboundTurnHandler(deps(text) as never)
      : m.createFollowupTurnHandler(deps(text) as never);
  try {
    await handler(claimed!, pool, { workerId: "seguimento" });
    await m.queue.completeJob(pool, claimed!.id, "seguimento");
    return { jobId: job.id, erro: null };
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "seguimento", err);
    return { jobId: job.id, erro: err as Error };
  }
}

async function respond(): Promise<{ jobId: string; erro: Error | null }> {
  const msg = await inboundNew(`pergunta ${crypto.randomUUID().slice(0, 6)}`);
  return run(
    "inbound_turn",
    {
      conversation_id: CONV,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      inbound_message_id: msg,
      crm_event_id: crypto.randomUUID(),
    },
    `resposta ${crypto.randomUUID().slice(0, 6)}`,
  );
}

async function resume(): Promise<{ jobId: string; erro: Error | null }> {
  const boundary = await m.readCurrentServiceBoundary(pool, ORG, CONV);
  expect(boundary, "a conversa do teste não tem fronteira de atendimento").not.toBeNull();
  return run(
    "followup_turn",
    { service_boundary: boundary, reason: "o cliente parou de responder" },
    `retomada ${crypto.randomUUID().slice(0, 6)}`,
  );
}


async function callMain(jobId: string) {
  const { rows } = await pool.query<{ purpose: string; model: string; origem_da_escolha: string; agent_id: string | null }>(
    `select purpose, model, origem_da_escolha, agent_id from llm_calls
      where organization_id = $1 and job_id = $2 and purpose <> 'checkpoint'
      order by created_at`,
    [ORG, jobId],
  );
  return rows;
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn")).createInboundTurnHandler,
    createFollowupTurnHandler: (await import("@/lib/agent-engine/agent/followup-turn")).createFollowupTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
    readCurrentServiceBoundary: (await import("@/lib/customer-service/fronteira-server")).readCurrentServiceBoundary,
  };

  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'seguimento-proprio','Seguimento Proprio','Seguimento Proprio') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Lead do Seguimento','+5511900000888') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'seguimento-proprio-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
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
     values ($1, $2, $3, 1, 'você é um vendedor', 'anthropic', $4, $5, 'published', now())
     on conflict (id) do nothing`,
    [VERSION, ORG, AGENT, TEMPLATE_OF_AGENT, SESSION],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [VERSION, AGENT]);
});

beforeEach(async () => {
  sent = [];
  await pool.query(`delete from ai_purpose_bindings where organization_id = $1`, [ORG]);
});

describe("the follow-up calls the model as `followup_turn`; the answer, like `agent_turn`", () => {
  it("no choice in the panel: the follow-up uses the published version template — nothing changes", async () => {
    const response = await respond();
    expect(response.erro).toBeNull();
    expect(await callMain(response.jobId)).toEqual([
      { purpose: "agent_turn", model: TEMPLATE_OF_AGENT, origem_da_escolha: "agente_publicado", agent_id: AGENT },
    ]);

    const resumeLocal = await resume();
    expect(resumeLocal.erro).toBeNull();
    expect(await callMain(resumeLocal.jobId)).toEqual([


      { purpose: "followup_turn", model: TEMPLATE_OF_AGENT, origem_da_escolha: "agente_publicado", agent_id: AGENT },
    ]);
  });

  it("with choice on the panel: the follow-up changes model, and the response to the customer is NO", async () => {
    await pool.query(
      `insert into ai_purpose_bindings (organization_id, purpose, provider, model_id, is_enabled)
       values ($1, 'followup_turn', 'anthropic', $2, true)`,
      [ORG, TEMPLATE_OF_FOLLOWUP],
    );

    const resumeLocal = await resume();
    expect(resumeLocal.erro).toBeNull();
    expect(await callMain(resumeLocal.jobId)).toEqual([
      { purpose: "followup_turn", model: TEMPLATE_OF_FOLLOWUP, origem_da_escolha: "binding", agent_id: AGENT },
    ]);

    expect(sent).toHaveLength(1);


    const response = await respond();
    expect(response.erro).toBeNull();
    expect(await callMain(response.jobId)).toEqual([
      { purpose: "agent_turn", model: TEMPLATE_OF_AGENT, origem_da_escolha: "agente_publicado", agent_id: AGENT },
    ]);
  });

  it("choose OFF in the panel: the follow-up returns to the published version model", async () => {
    await pool.query(
      `insert into ai_purpose_bindings (organization_id, purpose, provider, model_id, is_enabled)
       values ($1, 'followup_turn', 'anthropic', $2, false)`,
      [ORG, TEMPLATE_OF_FOLLOWUP],
    );
    const resumeLocal = await resume();
    expect(resumeLocal.erro).toBeNull();
    expect(await callMain(resumeLocal.jobId)).toEqual([
      { purpose: "followup_turn", model: TEMPLATE_OF_AGENT, origem_da_escolha: "agente_publicado", agent_id: AGENT },
    ]);
  });
});
