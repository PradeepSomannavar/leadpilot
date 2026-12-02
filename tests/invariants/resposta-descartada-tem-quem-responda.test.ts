import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
import type * as TurnoJaRespondido from "@/lib/agent-engine/agent/turno-ja-respondido";
import type * as Drain from "@/lib/agent-engine/edge/crm/drain";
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

const ORG = "eeb10000-0000-4000-8000-000000000001";
const CONTACT = "eeb10000-0000-4000-8000-000000000002";
const SESSION = "eeb10000-0000-4000-8000-000000000003";
const CONV = "eeb10000-0000-4000-8000-000000000004";

const CEILING = 120_000;
const QUESTION = "Eu precisava comprar um pneu para a minha D01";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  regua: typeof TurnoJaRespondido;
  queue: typeof Queue;
  drainTick: typeof Drain.drainTick;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

let sent = 0;


const agoSeconds = (s: number): string => new Date(Date.now() - s * 1000).toISOString();

async function inbound(text: string, inValue: string, sentAt = inValue): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device',$8,$7)`,
    [id, ORG, CONV, SESSION, CONTACT, text, inValue, sentAt],
  );
  return id;
}

async function dispatchByDrain(msgId: string): Promise<void> {
  const agent = crypto.randomUUID();
  const version = crypto.randomUUID();
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, ORG, `Agente resposta descartada ${agent}`],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now())`,
    [version, ORG, agent, SESSION],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  await pool.query(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status)
     values ($1::uuid, 'ai_agent.dispatch_requested', 'message', $2::uuid,
             jsonb_build_object('organization_id', $1::text, 'conversation_id', $3::text,
                                'contact_id', $4::text, 'channel_session_id', $5::text,
                                'inbound_message_id', $2::text),
             'pending')`,
    [ORG, msgId, CONV, CONTACT, SESSION],
  );
  try {
    await m.drainTick(
      pool,
      { batchSize: 20, intervalMs: 100, idleIntervalMs: 100, debounceMs: 0, reapTimeoutMs: 300_000 },
      m.createLogger(),
    );
  } finally {
    await pool.query("delete from ai_agents where id = $1", [agent]);
  }
}

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function template(arrival: { sentAt?: string } | null) {
  let calls = 0;
  return async () => {
    calls += 1;
    if (calls === 1) {
      if (arrival !== null) {
        const now = new Date().toISOString();
        await dispatchByDrain(await inbound(QUESTION, now, arrival.sentAt ?? now));
      }
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "c1",
            toolName: "send_message",
            input: JSON.stringify({ body: "Tudo bem também! Como posso te ajudar?" }),
          },
        ],
        finishReason: { unified: "tool-calls" as const, raw: undefined },
        usage: USE,
        warnings: [],
      };
    }
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({ commitments: [], objections: [], next_action: null, rolling_summary: "t" }),
        },
      ],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: USE,
      warnings: [],
    };
  };
}


async function runJob(jobId: string, fake: ReturnType<typeof template>): Promise<void> {
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "descartada", maxConcurrency: 1 });
  expect(claimed?.id).toBe(jobId);
  const handler = m.createInboundTurnHandler({
    crmCfg: { supabase: {} as never },
    llmCfg: { anthropicApiKey: "fake" } as never,
    knobs: {
      historyLimit: 10,
      maxContextTokens: 1000,
      notesIndexMaxTokens: 500,
      maxSteps: 12,
      queuedRetryDelayMs: 1000,
      respostaObsoletaTetoMs: CEILING,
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
    registry: m.createFakeRegistry(fake as never),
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
  await handler(claimed!, pool, { workerId: "descartada" });
  await m.queue.completeJob(pool, claimed!.id, "descartada");
}


async function shiftDuringWhichQuestionArrives(arrival: { sentAt?: string }): Promise<void> {
  await inbound("Oi", agoSeconds(20));
  const msg = await inbound("Tudo bem?", agoSeconds(15));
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
  await runJob(job.id, template(arrival));
}


async function jobsOfQuestion(): Promise<Array<{ id: string; status: string }>> {
  const { rows } = await pool.query<{ id: string; status: string }>(
    `select j.id, j.status from job_queue j
       join messages msg on msg.id = (j.payload->>'inbound_message_id')::uuid
      where j.organization_id = $1 and j.kind = 'inbound_turn' and msg.body = $2`,
    [ORG, QUESTION],
  );
  return rows;
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn"))
      .createInboundTurnHandler,
    regua: await import("@/lib/agent-engine/agent/turno-ja-respondido"),
    queue: await import("@/lib/agent-engine/queue/queue"),
    drainTick: (await import("@/lib/agent-engine/edge/crm/drain")).drainTick,
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'resposta-descartada','Resposta Descartada','Resposta Descartada') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'resposta-descartada-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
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
  sent = 0;
  await pool.query("delete from send_ledger where organization_id = $1", [ORG]);
  await pool.query("delete from messages where organization_id = $1", [ORG]);
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from event_log where organization_id = $1", [ORG]);
  await pool.query("delete from conversations where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where organization_id = $1", [ORG]);
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Cliente de teste','+5511900000977')`,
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

describe("the discarded answer has someone who will respond later", () => {
  it("Once the answer is discarded, the question takes its own turn and the customer receives only one answer", async () => {
    await shiftDuringWhichQuestionArrives({});
    expect(sent).toBe(0);



    const jobs = await jobsOfQuestion();
    expect(jobs).toEqual([{ id: expect.any(String), status: "pending" }]);

    await runJob(jobs[0]!.id, template(null));
    expect(sent).toBe(1);
  });

  it("ruler: message delivered late, older by the device than the last one read, is not obsolete", async () => {
    await inbound("Oi", agoSeconds(40));
    await inbound("Tudo bem?", agoSeconds(30));
    const job = crypto.randomUUID();
    await pool.query(
      `insert into job_queue (id, organization_id, contact_id, kind, payload, status, attempts)
       values ($1,$2,$3,'inbound_turn',$4,'done',1)`,
      [job, ORG, CONTACT, { conversation_id: CONV, ultima_inbound_vista_em: agoSeconds(30) }],
    );

    await inbound("mensagem atrasada", agoSeconds(2), agoSeconds(35));
    expect(
      await m.regua.respostaFicouObsoleta(
        pool,
        { organizationId: ORG, conversationId: CONV, jobId: job },
        CEILING,
      ),
    ).toBe(false);
  });

  it("delivered late, the drain won't respond, it won't hold the response", async () => {

    await shiftDuringWhichQuestionArrives({ sentAt: agoSeconds(17) });

    expect(await jobsOfQuestion()).toEqual([]);
    expect(sent).toBe(1);
  });
});
