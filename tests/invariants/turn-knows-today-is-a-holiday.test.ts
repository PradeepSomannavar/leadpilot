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


const ORG_BR = "eeeeeeee-0000-4000-8000-0000000000c1";
const CONTACT_BR = "eeeeeeee-0000-4000-8000-0000000000c2";
const SESSION_BR = "eeeeeeee-0000-4000-8000-0000000000c3";
const CONV_BR = "eeeeeeee-0000-4000-8000-0000000000c4";
const MSG_BR = "eeeeeeee-0000-4000-8000-0000000000c5";


const ORG_PT = "eeeeeeee-0000-4000-8000-0000000000d1";
const CONTACT_PT = "eeeeeeee-0000-4000-8000-0000000000d2";
const SESSION_PT = "eeeeeeee-0000-4000-8000-0000000000d3";
const CONV_PT = "eeeeeeee-0000-4000-8000-0000000000d4";
const MSG_PT = "eeeeeeee-0000-4000-8000-0000000000d5";


const INSTANTE = new Date("2026-11-03T00:00:00Z");

const INSTANTE_PT = new Date("2026-11-02T10:00:00Z");


const EXPECTED = "Hoje (02/11/2026) é feriado nacional no Brasil";

interface SendCapturado {
  body: string;
}

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

let sent: SendCapturado[] = [];

let promptsSeen: string[] = [];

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


function templateThatWritesPrompt() {
  let sentLocal = false;
  return async (options: { prompt: unknown }) => {
    promptsSeen.push(JSON.stringify(options.prompt));
    if (!sentLocal) {
      sentLocal = true;
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "c1",
            toolName: "send_message",
            input: JSON.stringify({ body: "oi, consigo te encaixar sim" }),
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

function buildsHandler(ofGenerate: unknown, instant: Date) {
  return m.createInboundTurnHandler({
    crmCfg: { supabase: {} as never },
    llmCfg: { anthropicApiKey: "chave-de-teste" } as never,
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
        send: async (i: SendCapturado) => {
          sent.push(i);
          return {
            kind: "sent" as const,
            idempotencyKey: `k${sent.length}`,
            messageId: `m${sent.length}`,
          };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING" }),
        capabilities: () => ({ freeform: true, media: true, audio: true }),
        costPerMessage: () => ({ currency: "BRL", cents: 0 }),
      }) as never,
    clock: () => instant,
    sleep: async () => {},
  });
}

interface Scenario {
  org: string;
  contato: string;
  conversa: string;
  mensagem: string;
  evento: string;
}

async function wheelShift(
  handler: ReturnType<typeof buildsHandler>,
  c: Scenario,
): Promise<Error | null> {
  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, c.org, {
    kind: "inbound_turn",
    leadId: c.contato,
    payload: {
      conversation_id: c.conversa,
      contact_id: c.contato,
      channel_session_id: c.org === ORG_BR ? SESSION_BR : SESSION_PT,
      inbound_message_id: c.mensagem,
      crm_event_id: c.evento,
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "feriado", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  try {
    await handler(claimed!, pool, { workerId: "feriado" });
    await m.queue.completeJob(pool, claimed!.id, "feriado");
    return null;
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "feriado", err);
    return err as Error;
  }
}

const BR: Scenario = {
  org: ORG_BR,
  contato: CONTACT_BR,
  conversa: CONV_BR,
  mensagem: MSG_BR,
  evento: "eeeeeeee-0000-4000-8000-0000000000c6",
};
const PT: Scenario = {
  org: ORG_PT,
  contato: CONTACT_PT,
  conversa: CONV_PT,
  mensagem: MSG_PT,
  evento: "eeeeeeee-0000-4000-8000-0000000000d6",
};

async function seed(
  c: Scenario,
  org: { slug: string; timezone: string; country: string | null },
  sessionId: string,
) {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, timezone, country)
     values ($1,$2,$3,$3,$4,$5)
     on conflict (id) do update set timezone = excluded.timezone, country = excluded.country`,
    [c.org, org.slug, `Feriado ${org.slug}`, org.timezone, org.country],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Lead do Feriado','+5511999990888') on conflict (id) do nothing`,
    [c.contato, c.org],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,$3,'WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [sessionId, c.org, `${org.slug}-session`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false) on conflict (id) do nothing`,
    [c.conversa, c.org, c.contato, sessionId],
  );
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered','oi, vocês abrem hoje?','external_device', now())
     on conflict (id) do nothing`,
    [c.mensagem, c.org, c.conversa, sessionId, c.contato],
  );
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn"))
      .createInboundTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };



  await seed(
    BR,
    { slug: "feriado-br", timezone: "America/Sao_Paulo", country: null },
    SESSION_BR,
  );
  await seed(PT, { slug: "feriado-pt", timezone: "Europe/Lisbon", country: "PT" }, SESSION_PT);

  await pool.query(
    `with v as (
       insert into playbook_versions (organization_id, layer, content)
       select null, 'platform', E'## Identidade\\nAssistente de teste.'
       where not exists (select 1 from playbook_pointers where organization_id is null and layer = 'platform')
       returning id)
     insert into playbook_pointers (organization_id, layer, version_id)
     select null, 'platform', id from v`,
  );
});

beforeEach(() => {
  sent = [];
  promptsSeen = [];
});

describe("shift prompt carries national holiday", () => {
  it("Brazilian organization: the opening says that TODAY is a holiday, on the LOCAL date", async () => {
    const error = await wheelShift(buildsHandler(templateThatWritesPrompt(), INSTANTE), BR);

    expect(error).toBeNull();
    expect(sent).toHaveLength(1);


    expect(promptsSeen.length).toBeGreaterThan(0);
    expect(promptsSeen[0]).toContain("## Feriado nacional");
    expect(promptsSeen[0]).toContain(EXPECTED);
  });

  it("the date is SÃO PAULO, not UTC — 9pm on 02/11, not 03/11", async () => {


    await wheelShift(buildsHandler(templateThatWritesPrompt(), INSTANTE), BR);

    expect(promptsSeen[0]).not.toContain("Hoje (03/11/2026)");
    expect(promptsSeen[0]).not.toContain("NÃO são feriados nacionais");
  });

  it("PORTUGAL organization does not receive Brazilian holidays", async () => {
    const error = await wheelShift(buildsHandler(templateThatWritesPrompt(), INSTANTE_PT), PT);

    expect(error).toBeNull();
    expect(promptsSeen[0]).not.toContain("Feriado nacional");
    expect(promptsSeen[0]).not.toContain("feriados nacionais no Brasil");

    expect(promptsSeen[0]).toContain("## Agora");
  });
});
