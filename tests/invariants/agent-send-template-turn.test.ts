import { beforeAll, beforeEach, describe, expect, it } from "vitest";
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

const ORG = "cccccccc-0000-4000-8000-000000000001";
const CONTACT = "cccccccc-0000-4000-8000-000000000002";

const SESSION_GOAL = "cccccccc-0000-4000-8000-000000000003";

const SESSION_WAHA = "cccccccc-0000-4000-8000-000000000013";
const CONV = "cccccccc-0000-4000-8000-000000000004";
const CONV_WAHA = "cccccccc-0000-4000-8000-000000000014";
const MSG = "cccccccc-0000-4000-8000-000000000005";
const MSG_WAHA = "cccccccc-0000-4000-8000-000000000015";

interface SendCapturado {
  body: string;
  template?: { name: string; language: string; values: Record<string, string> };
}

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;


let lastResultOfTool: unknown = null;
let sent: SendCapturado[] = [];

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

function templateThatCallsTemplate(input: Record<string, unknown>) {
  let called = false;
  return async (opts: { prompt?: unknown }) => {
    if (called) {
      const msgs = (opts.prompt ?? []) as Array<{ role: string; content?: unknown }>;
      for (const msg of msgs) {
        if (!Array.isArray(msg.content)) continue;
        for (const part of msg.content as Array<Record<string, unknown>>) {
          if (part.type === "tool-result") lastResultOfTool = part.output ?? part;
        }
      }
      return {
        content: [{ type: "text" as const, text: CHECKPOINT }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: USE,
        warnings: [],
      };
    }
    called = true;
    return {
      content: [
        {
          type: "tool-call" as const,
          toolCallId: "c1",
          toolName: "send_template",
          input: JSON.stringify(input),
        },
      ],
      finishReason: { unified: "tool-calls" as const, raw: undefined },
      usage: USE,
      warnings: [],
    };
  };
}

function buildsHandler(ofGenerate: unknown) {
  return m.createInboundTurnHandler({
    crmCfg: { supabase: {} as never },
    llmCfg: { anthropicApiKey: "fake" } as never,
    knobs: {
      historyLimit: 10,
      maxContextTokens: 1000,
      notesIndexMaxTokens: 500,
      maxSteps: 4,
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
        send: async (i: SendCapturado) => {
          sent.push(i);
          return { kind: "sent" as const, idempotencyKey: "k", messageId: "m1" };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING" }),
        capabilities: () => ({ freeform: false, media: true, audio: true }),
        costPerMessage: () => ({ currency: "BRL", cents: 0 }),
      }) as never,


    clock: () => new Date("2026-07-30T15:00:00Z"),
    sleep: async () => {},
  });
}

async function wheelShift(
  handler: ReturnType<typeof buildsHandler>,
  target: { conv: string; sessao: string; msg: string; evento: string },
): Promise<Error | null> {

  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: target.conv,
      contact_id: CONTACT,
      channel_session_id: target.sessao,
      inbound_message_id: target.msg,
      crm_event_id: target.evento,
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "tpl", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  try {
    await handler(claimed!, pool, { workerId: "tpl" });
    await m.queue.completeJob(pool, claimed!.id, "tpl");
    return null;
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "tpl", err);
    return err as Error;
  }
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn"))
      .createInboundTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };

  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'send-template-turn','Send Template Turn','Send Template Turn')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Lead Template','+5511900000777') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, provider, meta_phone_number_id,
                                   meta_waba_id, status, webhook_secret_encrypted)
     values ($1,$2,'meta_cloud','111','222','WORKING','\\x00'::bytea)
     on conflict (id) do nothing`,
    [SESSION_GOAL, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, provider, waha_session_name,
                                   status, webhook_secret_encrypted)
     values ($1,$2,'waha','tpl-waha','WORKING','\\x00'::bytea)
     on conflict (id) do nothing`,
    [SESSION_WAHA, ORG],
  );
  for (const [conv, session] of [
    [CONV, SESSION_GOAL],
    [CONV_WAHA, SESSION_WAHA],
  ] as const) {
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1,$2,$3,$4,'open',false) on conflict (id) do nothing`,
      [conv, ORG, CONTACT, session],
    );
  }


  for (const [msg, conv, session] of [
    [MSG, CONV, SESSION_GOAL],
    [MSG_WAHA, CONV_WAHA, SESSION_WAHA],
  ] as const) {
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_at)
       values ($1,$2,$3,$4,$5,'text','inbound','delivered','oi','external_device',
               now() - interval '30 hours')
       on conflict (id) do nothing`,
      [msg, ORG, conv, session, CONTACT],
    );
  }
  await pool.query(
    `insert into meta_templates (organization_id, waba_id, name, language, status, category,
                                 components, parameter_format, contract_hash)
     values ($1,'222','retomada','pt_BR','APPROVED','MARKETING',
       '[{"type":"BODY","text":"Oi {{1}}, tudo certo?"}]'::jsonb,'POSITIONAL','h-aprovado')
     on conflict (organization_id, waba_id, name, language) do update set status = 'APPROVED'`,
    [ORG],
  );

  await pool.query(
    `insert into meta_templates (organization_id, waba_id, name, language, status, category,
                                 components, parameter_format, contract_hash)
     values ($1,'222','em_analise','pt_BR','PENDING','MARKETING',
       '[{"type":"BODY","text":"Oi {{1}}, tudo certo?"}]'::jsonb,'POSITIONAL','h-pendente')
     on conflict (organization_id, waba_id, name, language) do update set status = 'PENDING'`,
    [ORG],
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

beforeEach(() => {
  sent = [];
  lastResultOfTool = null;
});

const TARGET_GOAL = { conv: CONV, sessao: SESSION_GOAL, msg: MSG, evento: "cccccccc-0000-4000-8000-000000000006" };
const TARGET_WAHA = { conv: CONV_WAHA, sessao: SESSION_WAHA, msg: MSG_WAHA, evento: "cccccccc-0000-4000-8000-000000000016" };

describe("full shift — send_template with 24h window CLOSED", () => {
  it("the template comes out, with rendered body and preserved identity", async () => {
    const error = await wheelShift(
      buildsHandler(
        templateThatCallsTemplate({ template_name: "retomada", language: "pt_BR", values: { "1": "Ana" } }),
      ),
      TARGET_GOAL,
    );
    expect(error).toBeNull();

    expect(sent).toHaveLength(1);
    const send = sent[0]!;


    expect(send.body).toBe("Oi Ana, tudo certo?");


    expect(send.template).toEqual({
      name: "retomada",
      language: "pt_BR",
      values: { "1": "Ana" },
    });
  });

  it("the gate messaging_window LETS it pass — it is the flag taking effect, not just existing", async () => {
    const error = await wheelShift(
      buildsHandler(
        templateThatCallsTemplate({ template_name: "retomada", language: "pt_BR", values: { "1": "Bia" } }),
      ),
      TARGET_GOAL,
    );
    expect(error).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toBe("Oi Bia, tudo certo?");
  });

  it("template PENDING is rejected, NOTHING comes out, and the template reads the reason", async () => {


    const error = await wheelShift(
      buildsHandler(
        templateThatCallsTemplate({ template_name: "em_analise", language: "pt_BR", values: { "1": "Ana" } }),
      ),
      TARGET_GOAL,
    );
    expect(error).toBeNull();


    expect(sent).toHaveLength(0);



    expect(JSON.stringify(lastResultOfTool)).toMatch(/template_nao_aprovado/);
    expect(JSON.stringify(lastResultOfTool)).toMatch(/PENDING/);
  });

  it("Non-existent template also does not send, and says that it is for a human to configure", async () => {
    const error = await wheelShift(
      buildsHandler(
        templateThatCallsTemplate({ template_name: "nao_existe", language: "pt_BR", values: {} }),
      ),
      TARGET_GOAL,
    );
    expect(error).toBeNull();
    expect(sent).toHaveLength(0);
    expect(JSON.stringify(lastResultOfTool)).toMatch(/template_desconhecido/);
  });
});

describe("full shift — WAHA channel does not receive the tool", () => {
  it("the model TRIES to use the tool and it is not there — no template is assembled", async () => {
    const error = await wheelShift(
      buildsHandler(
        templateThatCallsTemplate({ template_name: "retomada", language: "pt_BR", values: { "1": "Ana" } }),
      ),
      TARGET_WAHA,
    );
    void error;
    expect(sent.every((e) => e.template === undefined)).toBe(true);
  });
});
