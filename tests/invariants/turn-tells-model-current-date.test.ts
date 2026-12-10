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

const ORG = "dddddddd-0000-4000-8000-0000000000b1";
const CONTACT = "dddddddd-0000-4000-8000-0000000000b2";
const SESSION = "dddddddd-0000-4000-8000-0000000000b3";
const CONV = "dddddddd-0000-4000-8000-0000000000b4";
const MSG = "dddddddd-0000-4000-8000-0000000000b5";
const CRM_EVENT = "dddddddd-0000-4000-8000-0000000000b6";


const INSTANTE = new Date("2026-09-04T17:30:00Z");


const EXPECTED_MANAUS = "sexta-feira, 04/09/2026, 13:30 (America/Manaus)";
const BLOCK_OF_PACING = "sexta-feira, 04/09/2026, 14:30 (America/Sao_Paulo)";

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

async function wheelShift(handler: ReturnType<typeof buildsHandler>): Promise<Error | null> {
  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: CONV,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      inbound_message_id: MSG,
      crm_event_id: CRM_EVENT,
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "relogio", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  try {
    await handler(claimed!, pool, { workerId: "relogio" });
    await m.queue.completeJob(pool, claimed!.id, "relogio");
    return null;
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "relogio", err);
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
    `insert into organizations (id, slug, legal_name, display_name, timezone)
     values ($1,'relogio-do-turno','Relogio do Turno','Relogio do Turno','America/Manaus')
     on conflict (id) do update set timezone = excluded.timezone`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Lead do Relogio','+5592900000777') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'relogio-do-turno-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false) on conflict (id) do nothing`,
    [CONV, ORG, CONTACT, SESSION],
  );
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered','oi, dá pra marcar quinta?','external_device', now())
     on conflict (id) do nothing`,
    [MSG, ORG, CONV, SESSION, CONTACT],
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
  promptsSeen = [];
});

describe("shift prompt loads today's date", () => {
  it("the opening takes day of the week, date and time — in the ORGANIZATION’s time zone", async () => {
    const error = await wheelShift(buildsHandler(templateThatWritesPrompt(), INSTANTE));

    expect(error).toBeNull();
    expect(sent).toHaveLength(1);


    expect(promptsSeen.length).toBeGreaterThan(0);
    expect(promptsSeen[0]).toContain("## Agora");
    expect(promptsSeen[0]).toContain(EXPECTED_MANAUS);
  });

  it("DO NOT use the pacing spindle — the org is from Manaus and the channel does not have a knob", async () => {


    await wheelShift(buildsHandler(templateThatWritesPrompt(), INSTANTE));

    expect(promptsSeen[0]).not.toContain(BLOCK_OF_PACING);
    expect(promptsSeen[0]).not.toContain("America/Sao_Paulo");
  });

  it("the absolute instant goes together — this is the format that calendar tools require", async () => {
    await wheelShift(buildsHandler(templateThatWritesPrompt(), INSTANTE));

    expect(promptsSeen[0]).toContain("instante_absoluto: 2026-09-04T17:30:00.000Z");
  });
});
