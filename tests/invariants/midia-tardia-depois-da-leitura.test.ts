import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";

import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
import type * as MidiaDerivavel from "@/lib/agent-engine/edge/crm/midia-derivavel";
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
  max: 4,
});

const ORG = "eeb20000-0000-4000-8000-000000000001";
const CONTACT = "eeb20000-0000-4000-8000-000000000002";
const SESSION = "eeb20000-0000-4000-8000-000000000003";
const CONV = "eeb20000-0000-4000-8000-000000000004";


const CEILING = 120_000;
const QUESTION = "Tudo bem?";
const TRANSCRIPTION = "oi, o quarto estava sujo e ninguém apareceu para limpar";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  midiaDerivavelPendente: typeof MidiaDerivavel.midiaDerivavelPendente;
  regua: typeof TurnoJaRespondido;
  queue: typeof Queue;
  drainTick: typeof Drain.drainTick;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

let sent = 0;


const carimbos: { leitura: number | null; anotacao: number | null; envio: number | null } = {
  leitura: null,
  anotacao: null,
  envio: null,
};

const agoSeconds = (s: number): string => new Date(Date.now() - s * 1000).toISOString();


async function inbound(text: string, inValue: string): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device',$7,$7)`,
    [id, ORG, CONV, SESSION, CONTACT, text, inValue],
  );
  return id;
}

async function audio(inValue: string, status: string | null = null): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, media_url, media_mime, media_derived_status, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'audio','inbound','delivered',null,$6,'audio/ogg',$7,'external_device',$8,$8)`,
    [id, ORG, CONV, SESSION, CONTACT, `https://cdn.example/${id}.ogg`, status, inValue],
  );
  return id;
}


async function derivar(id: string): Promise<void> {
  await pool.query(
    `update messages set media_derived_status = 'ready', media_derived_text = $2 where id = $1`,
    [id, TRANSCRIPTION],
  );
}

function poolEspiao(
  real: pg.Pool,
  injection: { antesDe: "sem_midia" | "anotacao"; executar: () => Promise<void> } | null,
): pg.Pool {
  let injetou = false;
  let notes = 0;
  const queryOriginal = real.query.bind(real) as unknown as (
    sql: unknown,
    params?: unknown,
  ) => Promise<unknown>;
  return new Proxy(real, {
    get(target, prop, recv) {
      if (prop === "query") {
        return async (sql: unknown, params?: unknown) => {
          const text = typeof sql === "string" ? sql : "";


          const isAnnotation =
            text.includes("update job_queue") && text.includes("ultima_inbound_vista_em");


          const isSend = text.includes("as obsoleta");
          const isReading = text.includes("media_storage_path, media_mime");
          const isCheckOfAverage =
            text.includes("media_derived_status") && text.includes("media_url is not null");
          if (isReading && carimbos.leitura === null) carimbos.leitura = Date.now();
          if (isSend && carimbos.envio === null) carimbos.envio = Date.now();
          if (isAnnotation) {
            notes += 1;
            if (injection !== null && !injetou && injection.antesDe === "anotacao" && notes === 2) {
              injetou = true;
              await injection.executar();
            }
            carimbos.anotacao = Date.now();
          }
          if (injection !== null && !injetou && injection.antesDe === "sem_midia" && isCheckOfAverage) {
            injetou = true;
            await injection.executar();
          }
          return queryOriginal(sql, params);
        };
      }
      const value = Reflect.get(target, prop, recv);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as pg.Pool;
}

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};


function template(onFirstCall?: () => Promise<void> | void) {
  let calls = 0;
  return async () => {
    calls += 1;
    if (calls === 1) {
      if (onFirstCall !== undefined) await onFirstCall();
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

async function runJob(
  jobId: string,
  fake: ReturnType<typeof template>,
  options: {
    injecao?: { antesDe: "sem_midia" | "anotacao"; executar: () => Promise<void> } | null;
    aoDormir?: () => Promise<void> | void;
  } = {},
): Promise<void> {
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "midia-tardia", maxConcurrency: 1 });
  expect(claimed?.id).toBe(jobId);
  const handler = m.createInboundTurnHandler({
    crmCfg: { supabase: {} as never },
    llmCfg: { anthropicApiKey: "chave-de-teste" } as never,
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
    sleep: async () => {
      if (options.aoDormir !== undefined) await options.aoDormir();
    },
  });
  await handler(claimed!, poolEspiao(pool, options.injecao ?? null), { workerId: "midia-tardia" });
  await m.queue.completeJob(pool, claimed!.id, "midia-tardia");
}


async function annotationOfJob(jobId: string): Promise<Date | null> {
  const { rows } = await pool.query<{ em: Date | null }>(
    `select (payload->>'ultima_inbound_vista_em')::timestamptz as em
       from job_queue where organization_id = $1 and id = $2`,
    [ORG, jobId],
  );
  return rows[0]?.em ?? null;
}

async function jobOfShift(inboundMessageId: string): Promise<string> {
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: CONV,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      inbound_message_id: inboundMessageId,
      crm_event_id: crypto.randomUUID(),
    },
    maxAttempts: 1,
  });
  return job.id;
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn"))
      .createInboundTurnHandler,
    midiaDerivavelPendente: (await import("@/lib/agent-engine/edge/crm/midia-derivavel"))
      .midiaDerivavelPendente,
    regua: await import("@/lib/agent-engine/agent/turno-ja-respondido"),
    queue: await import("@/lib/agent-engine/queue/queue"),
    drainTick: (await import("@/lib/agent-engine/edge/crm/drain")).drainTick,
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'midia-tardia','Midia Tardia','Midia Tardia') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'midia-tardia-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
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
  carimbos.leitura = null;
  carimbos.anotacao = null;
  carimbos.envio = null;
  await pool.query("delete from send_ledger where organization_id = $1", [ORG]);
  await pool.query("delete from messages where organization_id = $1", [ORG]);
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from event_log where organization_id = $1", [ORG]);
  await pool.query("delete from conversations where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where organization_id = $1", [ORG]);
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1,$2,'Cliente de teste','+5511988887777')`,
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

describe("#3845 — media arriving after the last context reading", () => {
  it("MEASUREMENT 0: pending media ruler against Postgres REAL sees incoming audio", async () => {
    const id = await audio(new Date().toISOString());
    const pending = await m.midiaDerivavelPendente(pool, {
      organizationId: ORG,
      conversationId: CONV,
    });
    const { rows } = await pool.query<{ tipo: string }>(
      `select pg_typeof(created_at)::text as tipo from messages where id = $1`,
      [id],
    );
    process.stderr.write(
      `[#3845] medição 0: midiaDerivavelPendente = ${
        pending === null ? "null" : JSON.stringify(pending)
      }; created_at é ${rows[0]?.tipo}\n`,
    );
    expect(pending, "a régua não viu o áudio pendente que está na conversa").not.toBeNull();
  });

  it("MEASUREMENT 1: audio that arrives AFTER reading (in the model call) is not responded to blindly", async () => {


    await inbound("Oi", agoSeconds(20));
    const question = await inbound(QUESTION, agoSeconds(15));
    const job = await jobOfShift(question);

    let arrivedIn: Date | null = null;
    await runJob(job, template(async () => {
      arrivedIn = new Date();
      await audio(new Date().toISOString());
    }));



    expect(sent).toBe(0);
    const annotation = await annotationOfJob(job);
    expect(annotation, "o turno não anotou o que viu").not.toBeNull();
    expect(arrivedIn!.getTime(), "o áudio chegou antes da anotação — fixture errada").toBeGreaterThan(
      annotation!.getTime(),
    );


    process.stderr.write(
      `[#3845] medição 1: leitura→tentativa de envio = ${
        carimbos.envio !== null && carimbos.leitura !== null
          ? carimbos.envio - carimbos.leitura
          : "n/a"
      } ms (modelo fake, sem latência de provedor); anotação ${annotation!.toISOString()} < áudio ${arrivedIn!.toISOString()}\n`,
    );
  });

  it("WINDOW CASE: audio between last lead check and annotation is not promised by the annotation", async () => {

    await inbound("Oi", agoSeconds(20));
    const question = await inbound(QUESTION, agoSeconds(15));
    const audioExpected = await audio(agoSeconds(3));
    const job = await jobOfShift(question);

    let tardioIn: Date | null = null;
    let tardioId = "";
    let alreadyDerivou = false;
    await runJob(job, template(), {
      injecao: {
        antesDe: "anotacao",
        executar: async () => {
          tardioIn = new Date();
          tardioId = await audio(tardioIn.toISOString());
        },
      },
      aoDormir: async () => {
        if (!alreadyDerivou) {
          alreadyDerivou = true;
          await derivar(audioExpected);
        }
      },
    });

    expect(
      sent,
      "saiu resposta escrita antes de o áudio tardio ter texto — o cliente recebe uma resposta que ignora o que acabou de mandar",
    ).toBe(0);

    expect(tardioId, "a injeção da bancada não rodou").not.toBe("");
    const annotation = await annotationOfJob(job);
    expect(annotation).not.toBeNull();

    expect(annotation!.getTime(), "a anotação prometeu um áudio que o turno não leu").toBeLessThan(
      tardioIn!.getTime(),
    );


    expect(
      await m.regua.ultimaInboundJaRespondida(pool, {
        organizationId: ORG,
        contactId: CONTACT,
        conversationId: CONV,
        jobId: crypto.randomUUID(),
      }),
      "o job do áudio tardio foi calado — o cliente recebeu resposta sem o texto e ninguém respondeu ao áudio",
    ).toBe(false);

    process.stderr.write(
      `[#3845] medição 2: janela anotação→leitura = ${
        carimbos.leitura !== null && carimbos.anotacao !== null
          ? carimbos.leitura - carimbos.anotacao
          : "n/a"
      } ms (um round-trip ao Postgres local); áudio tardio ${tardioIn!.toISOString()} > anotação ${annotation!.toISOString()}\n`,
    );
  });

  it("NO REGRESSION: audio that drifted during the wait remains promised (no double response)", async () => {
    await inbound("Oi", agoSeconds(20));
    const question = await inbound(QUESTION, agoSeconds(15));
    const audioExpected = await audio(agoSeconds(3));
    const job = await jobOfShift(question);

    let alreadyDerivou = false;
    await runJob(job, template(), {
      aoDormir: async () => {
        if (!alreadyDerivou) {
          alreadyDerivou = true;
          await derivar(audioExpected);
        }
      },
    });

    const { rows } = await pool.query<{ em: Date }>(
      `select created_at as em from messages where id = $1`,
      [audioExpected],
    );
    const annotation = await annotationOfJob(job);


    expect(annotation!.getTime()).toBeGreaterThanOrEqual(rows[0]!.em.getTime());
    expect(sent).toBe(1);

    process.stderr.write(
      `[#3845] medição 3: anotação→guarda de envio = ${
        carimbos.envio !== null && carimbos.anotacao !== null
          ? carimbos.envio - carimbos.anotacao
          : "n/a"
      } ms; leitura→guarda = ${
        carimbos.envio !== null && carimbos.leitura !== null
          ? carimbos.envio - carimbos.leitura
          : "n/a"
      } ms (piso, modelo fake sem latência)\n`,
    );
  });
});
