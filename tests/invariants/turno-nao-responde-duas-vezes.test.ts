import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
import type * as TurnoJaRespondido from "@/lib/agent-engine/agent/turno-ja-respondido";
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

const ORG = "ddd10000-0000-4000-8000-000000000001";
const CONTACT = "ddd10000-0000-4000-8000-000000000002";
const SESSION = "ddd10000-0000-4000-8000-000000000003";
const CONV = "ddd10000-0000-4000-8000-000000000004";
const OTHER_CONV = "ddd10000-0000-4000-8000-000000000005";

const OTHER_SESSION = "ddd10000-0000-4000-8000-000000000006";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  regua: typeof TurnoJaRespondido;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

let templateCalled = 0;
let sent = 0;

const T = (hhmmss: string): string => `2026-09-24T14:${hhmmss}-03:00`;

async function inbound(text: string, inValue: string, conv = CONV): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device',$7,$7)`,
    [id, ORG, conv, conv === CONV ? SESSION : OTHER_SESSION, CONTACT, text, inValue],
  );
  return id;
}

async function shiftFinished(opts: {
  vistoAte: string | null;
  envio?: { status: "accepted" | "queued" | "vetoed" | "failed"; em: string; conv?: string };
  kind?: "inbound_turn" | "followup_turn";
}): Promise<string> {
  const jobId = crypto.randomUUID();
  const payload: Record<string, unknown> = { conversation_id: CONV };
  if (opts.vistoAte !== null) payload.ultima_inbound_vista_em = opts.vistoAte;
  await pool.query(
    `insert into job_queue (id, organization_id, contact_id, kind, payload, status, attempts)
     values ($1,$2,$3,$4,$5,'done',1)`,
    [jobId, ORG, CONTACT, opts.kind ?? "inbound_turn", payload],
  );
  if (opts.envio) {
    const msgId = crypto.randomUUID();
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_at, created_at)
       values ($1,$2,$3,$4,$5,'text','outbound','sent','Perfeito…','ai',$6,$6)`,
      [msgId, ORG, opts.envio.conv ?? CONV, opts.envio.conv === OTHER_CONV ? OTHER_SESSION : SESSION, CONTACT, opts.envio.em],
    );
    await pool.query(
      `insert into send_ledger (organization_id, contact_id, job_id, seq, body_hash, status, crm_message_id)
       values ($1,$2,$3,1,'h',$4,$5)`,
      [ORG, CONTACT, jobId, opts.envio.status, msgId],
    );
  }
  return jobId;
}

const target = (jobId: string, conversationId = CONV) => ({
  organizationId: ORG,
  contactId: CONTACT,
  conversationId,
  jobId,
});

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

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
    registry: m.createFakeRegistry((async () => {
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
    }) as never),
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
}


async function wheelHandler(msgId: string): Promise<string> {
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
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "dup", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  try {
    await buildsHandler()(claimed!, pool, { workerId: "dup" });
    await m.queue.completeJob(pool, claimed!.id, "dup");
  } catch (err) {
    await m.queue.failJob(pool, claimed!.id, "dup", err);
    throw err;
  }
  return job.id;
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn"))
      .createInboundTurnHandler,
    regua: await import("@/lib/agent-engine/agent/turno-ja-respondido"),
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'turno-duplicado','Turno Duplicado','Turno Duplicado') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'turno-duplicado-session','WORKING','\\x00'::bytea),
            ($3,$2,'turno-duplicado-outra','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG, OTHER_SESSION],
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
  templateCalled = 0;
  sent = 0;
  await pool.query("delete from send_ledger where organization_id = $1", [ORG]);
  await pool.query("delete from messages where organization_id = $1", [ORG]);
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from conversations where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where organization_id = $1", [ORG]);
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Tina de teste','+5511900000888')`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false), ($5,$2,$3,$6,'ai_handling',false)`,
    [CONV, ORG, CONTACT, SESSION, OTHER_CONV, OTHER_SESSION],
  );
});

describe("the ruler: has another shift seen and responded to the customer's last message?", () => {
  it("the measured case — the previous shift read 365 and responded: the 365 job shuts down", async () => {
    await inbound("Yes", T("02:39"));
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "accepted", em: T("04:26") } });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(true);
  });

  it("sending while still in the WhatsApp queue (queued) is also a response", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "queued", em: T("04:26") } });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(true);
  });

  it("shift that read it BEFORE the message arrived and sent it afterwards does not shut up its shift", async () => {
    await inbound("Yes", T("02:39"));
    await inbound("365,00 2x na semana", T("04:04"));

    await shiftFinished({ vistoAte: T("02:39"), envio: { status: "accepted", em: T("04:26") } });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("shift that saw the message but did not send it (veto or failure) does not silence the following", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "vetoed", em: T("04:26") } });
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "failed", em: T("04:27") } });
    await shiftFinished({ vistoAte: T("04:04") });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("new message from the customer after the response: responds again", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "accepted", em: T("04:26") } });
    await inbound("e como funciona o teste?", T("04:40"));
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("the job itself does not count (retrying after sending is a matter of send_ledger)", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    const own = await shiftFinished({
      vistoAte: T("04:04"),
      envio: { status: "accepted", em: T("04:26") },
    });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(own))).toBe(false);
  });

  it("response sent in ANOTHER contact conversation does not count", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({
      vistoAte: T("04:04"),
      envio: { status: "accepted", em: T("04:26"), conv: OTHER_CONV },
    });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("follow-up is not an answer to the customer's question", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({
      vistoAte: T("04:04"),
      envio: { status: "accepted", em: T("04:26") },
      kind: "followup_turn",
    });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("job prior to this change (without annotation) doesn't shut anyone up", async () => {
    await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({ vistoAte: null, envio: { status: "accepted", em: T("04:26") } });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("conversation without inbound: nothing to keep quiet", async () => {
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "accepted", em: T("04:26") } });
    expect(await m.regua.ultimaInboundJaRespondida(pool, target(crypto.randomUUID()))).toBe(false);
  });

  it("the annotation writes the newest inbound and does not delete another key from the payload", async () => {
    await inbound("Yes", T("02:39"));
    await inbound("365,00 2x na semana", T("04:04"));
    await inbound("de outra conversa", T("04:30"), OTHER_CONV);
    const jobId = await shiftFinished({ vistoAte: null });
    await pool.query(
      `update job_queue set payload = payload || '{"held_run_after":"x"}' where id = $1`,
      [jobId],
    );
    await m.regua.anotarUltimaInboundVista(pool, target(jobId));
    const { rows } = await pool.query<{ visto: string; held: string | null; conv: string | null }>(
      `select (payload->>'ultima_inbound_vista_em')::timestamptz = $2::timestamptz as visto,
              payload->>'held_run_after' as held, payload->>'conversation_id' as conv
         from job_queue where id = $1`,
      [jobId, T("04:04")],
    );
    expect(rows[0]).toEqual({ visto: true, held: "x", conv: CONV });
  });
});

describe("the port: the actual inbound_turn handler", () => {
  it("does not call the model or send it when another shift has already responded to the last message", async () => {
    await inbound("Yes", T("02:39"));
    const msg365 = await inbound("365,00 2x na semana", T("04:04"));
    await shiftFinished({ vistoAte: T("04:04"), envio: { status: "accepted", em: T("04:26") } });

    await wheelHandler(msg365);

    expect(templateCalled).toBe(0);
    expect(sent).toBe(0);
  });

  it("control: without a previous response, the shift runs and writes down what it saw in the job itself", async () => {
    await inbound("Yes", T("02:39"));
    const msg365 = await inbound("365,00 2x na semana", T("04:04"));

    await shiftFinished({ vistoAte: T("02:39"), envio: { status: "accepted", em: T("04:26") } });

    const jobId = await wheelHandler(msg365);

    expect(templateCalled).toBeGreaterThan(0);
    const { rows } = await pool.query<{ ok: boolean }>(
      `select (payload->>'ultima_inbound_vista_em')::timestamptz = $2::timestamptz as ok
         from job_queue where id = $1`,
      [jobId, T("04:04")],
    );
    expect(rows[0]?.ok).toBe(true);
  });
});

describe("obsolete answer: did the client write again while the shift was thinking?", () => {

  const agoSeconds = (s: number): string => new Date(Date.now() - s * 1000).toISOString();
  const CEILING = 120_000;


  async function shiftInProgress(visaUntil: string | null): Promise<string> {
    return shiftFinished({ vistoAte: visaUntil });
  }

  it("the measured case — read the greetings, the question arrived during the shift: do not send", async () => {
    await inbound("Oi", agoSeconds(40));
    await inbound("Boa tarde", agoSeconds(36));
    const job = await shiftInProgress(agoSeconds(36));
    await inbound("Eu precisava comprar um pneu para a minha D01", agoSeconds(15));
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), CEILING)).toBe(true);
  });

  it("nothing arrived after reading: send", async () => {
    await inbound("Oi", agoSeconds(40));
    const job = await shiftInProgress(agoSeconds(40));
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), CEILING)).toBe(false);
  });

  it("customer without response for more than the ceiling: sends even out of date (silence is worse)", async () => {
    await inbound("Oi", agoSeconds(300));
    const job = await shiftInProgress(agoSeconds(300));
    await inbound("alguém aí?", agoSeconds(10));
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), CEILING)).toBe(false);
  });

  it("the ceiling counts from our last response, not from the first message in the conversation", async () => {
    await inbound("mensagem de ontem", agoSeconds(86_400));
    await shiftFinished({ vistoAte: agoSeconds(86_400), envio: { status: "accepted", em: agoSeconds(86_000) } });
    await inbound("Oi de novo", agoSeconds(30));
    const job = await shiftInProgress(agoSeconds(30));
    await inbound("queria marcar revisão", agoSeconds(5));
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), CEILING)).toBe(true);
  });

  it("new message in ANOTHER contact conversation does not make this one obsolete", async () => {
    await inbound("Oi", agoSeconds(40));
    const job = await shiftInProgress(agoSeconds(40));
    await inbound("em outro número", agoSeconds(5), OTHER_CONV);
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), CEILING)).toBe(false);
  });

  it("job without annotation (follow-up, or prior to the change) is never obsolete", async () => {
    await inbound("Oi", agoSeconds(40));
    const job = await shiftInProgress(null);
    await inbound("pergunta", agoSeconds(5));
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), CEILING)).toBe(false);
  });

  it("ceiling 0 turns off the ruler", async () => {
    await inbound("Oi", agoSeconds(40));
    const job = await shiftInProgress(agoSeconds(40));
    await inbound("pergunta", agoSeconds(5));
    expect(await m.regua.respostaFicouObsoleta(pool, target(job), 0)).toBe(false);
  });
});

describe("obsolete response — the port: the real handler does not send what has become outdated", () => {
  const agoSeconds = (s: number): string => new Date(Date.now() - s * 1000).toISOString();

  function templateThatDelay(results: unknown[]) {
    let calls = 0;
    return async (opts: { prompt?: unknown }) => {
      for (const msg of (opts.prompt ?? []) as Array<{ content?: unknown }>) {
        if (!Array.isArray(msg.content)) continue;
        for (const part of msg.content as Array<Record<string, unknown>>) {
          if (part.type === "tool-result") results.push(part.output ?? part);
        }
      }
      calls += 1;
      if (calls === 1) {
        await inbound("Eu precisava comprar um pneu para a minha D01", new Date().toISOString());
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

  async function run(ceilingMs: number): Promise<unknown[]> {
    const results: unknown[] = [];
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
    const [claimed] = await m.queue.claimJobs(pool, { workerId: "obs", maxConcurrency: 1 });
    expect(claimed?.id).toBe(job.id);
    const handler = m.createInboundTurnHandler({
      crmCfg: { supabase: {} as never },
      llmCfg: { anthropicApiKey: "fake" } as never,
      knobs: {
        historyLimit: 10,
        maxContextTokens: 1000,
        notesIndexMaxTokens: 500,
        maxSteps: 12,
        queuedRetryDelayMs: 1000,
        respostaObsoletaTetoMs: ceilingMs,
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
      registry: m.createFakeRegistry(templateThatDelay(results) as never),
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
    await handler(claimed!, pool, { workerId: "obs" });
    await m.queue.completeJob(pool, claimed!.id, "obs");
    return results;
  }

  it("the question arrived while the model was thinking: the outdated answer does not come out", async () => {
    const results = await run(120_000);
    expect(sent).toBe(0);
    expect(JSON.stringify(results)).toContain("resposta_obsoleta");
  });

  it("control: with the ruler off, the same scene sends (it is the defect as before)", async () => {
    await run(0);
    expect(sent).toBe(1);
  });
});

