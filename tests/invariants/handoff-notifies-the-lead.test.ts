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

const ORG = "eeee0000-0000-4000-8000-000000000001";
const CONTACT = "eeee0000-0000-4000-8000-000000000002";
const SESSION = "eeee0000-0000-4000-8000-000000000003";
const CONV = "eeee0000-0000-4000-8000-000000000004";

interface SendCapturado {
  body: string;

  forceHumanNoEnvio: boolean;
}

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

let sent: SendCapturado[] = [];
let templateCalled = 0;

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function templateOfControl() {
  return async () => {
    templateCalled += 1;
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            commitments: [],
            objections: [],
            next_action: null,
            rolling_summary: "turno de teste",
          }),
        },
      ],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: USE,
      warnings: [],
    };
  };
}

function buildsHandler() {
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
    registry: m.createFakeRegistry(templateOfControl() as never),
    channel: () =>
      ({
        channel: "captura",
        send: async (i: { body: string }) => {


          const { rows } = await pool.query<{ force_human: boolean }>(
            "select force_human from contacts where id = $1",
            [CONTACT],
          );
          sent.push({ body: i.body, forceHumanNoEnvio: rows[0]?.force_human === true });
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
    clock: () => new Date("2026-07-28T18:00:00Z"),
    sleep: async () => {},
  });
}


async function wheelShiftWith(text: string): Promise<void> {
  const msgId = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device', now())`,
    [msgId, ORG, CONV, SESSION, CONTACT, text],
  );
  await pool.query("update job_queue set status = 'done' where status = 'pending'");
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: CONV,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      inbound_message_id: msgId,
      crm_event_id: crypto.randomUUID(),
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "aviso", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  try {
    await buildsHandler()(claimed!, pool, { workerId: "aviso" });
    await m.queue.completeJob(pool, claimed!.id, "aviso");
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "aviso", err);
    throw err;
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
     values ($1,'handoff-avisa','Handoff Avisa','Handoff Avisa') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'handoff-avisa-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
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
  sent = [];
  templateCalled = 0;


  await pool.query("delete from messages where organization_id = $1", [ORG]);
  await pool.query("delete from send_ledger where organization_id = $1", [ORG]);
  await pool.query("delete from outbound_copies where organization_id = $1", [ORG]);
  await pool.query("delete from agent_inbox_items where organization_id = $1", [ORG]);
  await pool.query("delete from conversations where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where organization_id = $1", [ORG]);
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number, force_human)
     values ($1,$2,'Lead que pede humano','+5511900000777', false)`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false)`,
    [CONV, ORG, CONTACT, SESSION],
  );
});

describe("explicit request from attendant", () => {
  it("the lead RECEIVES a response — and it is not empty", async () => {
    await wheelShiftWith("preciso de falar com atendente");
    expect(
      sent.map((e) => e.body),
      "o defeito original: pedido explícito de humano e ZERO mensagens ao lead",
    ).toHaveLength(1);
    expect(sent[0]!.body.length).toBeGreaterThan(20);
  });

  it("the warning went out BEFORE the lock was armed", async () => {


    await wheelShiftWith("preciso de falar com atendente");
    expect(sent[0]!.forceHumanNoEnvio, "avisou depois de armar a trava que veta o aviso").toBe(
      false,
    );
    const { rows } = await pool.query<{ force_human: boolean }>(
      "select force_human from contacts where id = $1",
      [CONTACT],
    );
    expect(rows[0]!.force_human, "a passagem não aconteceu — o teste mediu outra coisa").toBe(true);
  });

  it("no tokens spent: deviation remains deterministic", async () => {
    await wheelShiftWith("preciso de falar com atendente");
    expect(templateCalled, "o desvio passou a chamar o modelo — custo por pedido de humano").toBe(0);
  });

  it("the conversation is returned to the human queue and silenced", async () => {
    await wheelShiftWith("preciso de falar com atendente");
    const { rows } = await pool.query<{ status: string; silencio: string | null; motivo: string | null }>(
      `select status, bot_silenced_until::text as silencio, last_handoff_reason as motivo
         from conversations where id = $1`,
      [CONV],
    );
    expect(rows[0]!.status).toBe("pending");
    expect(rows[0]!.silencio).toBe("infinity");
    expect(rows[0]!.motivo).toBe("requested_human");
  });

  it("the Center records that the customer HAS been notified", async () => {

    await wheelShiftWith("preciso de falar com atendente");
    const { rows } = await pool.query<{ body: string }>(
      "select body from agent_inbox_items where organization_id = $1 and kind = 'handoff'",
      [ORG],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.body).toMatch(/HAS ALREADY been notified/u);
  });

  it("control: NEUTRAL inbound does not trigger any passage", async () => {
    await wheelShiftWith("bom dia, qual o horário de vocês?");
    const { rows } = await pool.query<{ force_human: boolean }>(
      "select force_human from contacts where id = $1",
      [CONTACT],
    );
    expect(rows[0]!.force_human, "mensagem comum virou passagem para humano").toBe(false);
    expect(templateCalled, "turno normal não chamou o modelo — o harness não rodou").toBeGreaterThan(0);
  });

  it("lead already in handoff does not receive notification again", async () => {
    await wheelShiftWith("preciso de falar com atendente");
    expect(sent).toHaveLength(1);
    sent = [];
    await wheelShiftWith("e aí, alguém aí?");
    expect(sent, "o aviso repetiu a cada mensagem do lead já escalado").toHaveLength(0);
  });
});

describe("suspeita de opt-out", () => {
  it("receives confirmation of the stop, and it does not offer an attendant", async () => {
    await wheelShiftWith("não quero mais receber mensagens de vocês");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatch(/stop|end|won't send/iu);
    expect(sent[0]!.body).not.toMatch(/attendant/iu);
    expect(sent[0]!.forceHumanNoEnvio, "confirmou depois de armar a trava").toBe(false);
    const { rows } = await pool.query<{ motivo: string | null }>(
      "select last_handoff_reason as motivo from conversations where id = $1",
      [CONV],
    );
    expect(rows[0]!.motivo).toBe("suspected_optout");
  });
});
