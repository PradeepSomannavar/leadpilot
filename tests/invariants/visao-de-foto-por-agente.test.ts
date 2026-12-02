import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type * as AgentConfig from "@/lib/agent-engine/agent/agent-config";
import type * as InboundTurn from "@/lib/agent-engine/agent/inbound-turn";
import type * as LeadContext from "@/lib/agent-engine/edge/crm/get-lead-context";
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

const ORG = "c0909079-0000-4000-8000-000000000001";
const CONTACT = "c0909079-0000-4000-8000-000000000002";
const DESCRIPTION = "Tênis vermelho de corrida, tamanho 42, com a sola gasta no calcanhar";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
  loadAgentVersionConfig: typeof AgentConfig.loadAgentVersionConfig;
  MARCADOR_IMAGEM_NAO_VISTA: typeof LeadContext.MARCADOR_IMAGEM_NAO_VISTA;
};
let m: Modules;

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const text = (t: string) => ({
  content: [{ type: "text" as const, text: t }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: USE,
  warnings: [],
});
const send = (body: string) => ({
  content: [
    { type: "tool-call" as const, toolCallId: `c-${Math.random()}`, toolName: "send_message", input: JSON.stringify({ body }) },
  ],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage: USE,
  warnings: [],
});
const CLOSING = JSON.stringify({ commitments: [], objections: [], next_action: null, rolling_summary: "t" });


function template(speech: string) {
  const prompts: string[] = [];
  const script = [send(speech), text("ok")];
  const fake = async (options: { prompt: unknown }) => {
    prompts.push(JSON.stringify(options.prompt));
    return script[prompts.length - 1] ?? text(CLOSING);
  };
  return { fake, prompts };
}


async function agentInSession(view: boolean | null): Promise<{ session: string; conv: string; version: string; agent: string }> {
  const session = randomUUID();
  const conv = randomUUID();
  const agent = randomUUID();
  const version = randomUUID();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,$3,'WORKING','\\x00'::bytea)`,
    [session, ORG, `visao-${session.slice(0, 8)}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1,$2,$3,$4,'ai_handling',false)`,
    [conv, ORG, CONTACT, session],
  );
  await pool.query(`insert into ai_agents (id, organization_id, name, system_prompt) values ($1,$2,$3,'system')`, [
    agent,
    ORG,
    `Agente ${agent.slice(0, 8)}`,
  ]);

  if (view === null) {
    await pool.query(
      `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model,
                                      channel_session_id, status)
       values ($1,$2,$3,1,'system','anthropic','claude-sonnet-4-6',$4,'published')`,
      [version, ORG, agent, session],
    );
  } else {
    await pool.query(
      `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model,
                                      channel_session_id, status, image_vision_enabled)
       values ($1,$2,$3,1,'system','anthropic','claude-sonnet-4-6',$4,'published',$5)`,
      [version, ORG, agent, session, view],
    );
  }
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  return { session, conv, version, agent };
}


async function photoDescribed(session: string, conv: string, legenda: string | null): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction,
                           status, body, sent_via, sent_at, created_at, media_url, media_mime, media_storage_path,
                           media_derived_text, media_derived_status)
     values ($1,$2,$3,$4,$5,'image','inbound','delivered',$6,'external_device',now(),now(),
             'http://waha/files/x.jpg','image/jpeg',$7,$8,'ready')`,
    [id, ORG, conv, session, CONTACT, legenda, `${ORG}/${conv}/${id}.jpg`, DESCRIPTION],
  );
  return id;
}

async function shift(session: string, conv: string, inbound: string, fake: ReturnType<typeof template>["fake"]) {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: conv,
      contact_id: CONTACT,
      channel_session_id: session,
      inbound_message_id: inbound,
      crm_event_id: randomUUID(),
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "visao", maxConcurrency: 1 });
  expect(claimed?.id).toBe(job.id);
  let sent = 0;

  const supabase = {
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])]), error: null }),
      }),
    },
  };
  const handler = m.createInboundTurnHandler({
    crmCfg: { supabase: supabase as never },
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
  await handler(claimed!, pool, { workerId: "visao" });
  await m.queue.completeJob(pool, claimed!.id, "visao");
}


const inPrompt = (s: string) => JSON.stringify(s).slice(1, -1);

const IMAGE_NATIVE = '"mediaType":"image/jpeg"';

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn")).createInboundTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
    loadAgentVersionConfig: (await import("@/lib/agent-engine/agent/agent-config")).loadAgentVersionConfig,
    MARCADOR_IMAGEM_NAO_VISTA: (await import("@/lib/agent-engine/edge/crm/get-lead-context")).MARCADOR_IMAGEM_NAO_VISTA,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'visao-de-foto-por-agente','Visão por agente','Visão por agente') on conflict (id) do nothing`,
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

beforeEach(async () => {
  for (const t of ["send_ledger", "llm_calls", "agent_turn_traces", "messages", "job_queue", "event_log", "conversations", "contacts"]) {
    await pool.query(`delete from ${t} where organization_id = $1`, [ORG]);
  }
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1,$2,'Cliente','+5511900009079')`,
    [CONTACT, ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from event_log where organization_id = $1", [ORG]);
  await pool.end();
});

describe("the column (9108)", () => {
  it("true and NOT NULL are born, and the engine loader reads it", async () => {
    const { rows } = await pool.query<{ column_default: string | null; is_nullable: string }>(
      `select column_default, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'ai_agent_versions' and column_name = 'image_vision_enabled'`,
    );
    expect(rows).toEqual([{ column_default: "true", is_nullable: "NO" }]);

    const padrao = await agentInSession(null);
    expect((await m.loadAgentVersionConfig(pool, ORG, padrao.agent, padrao.version))?.imageVisionEnabled).toBe(true);
    const disabled = await agentInSession(false);
    expect((await m.loadAgentVersionConfig(pool, ORG, disabled.agent, disabled.version))?.imageVisionEnabled).toBe(
      false,
    );
  });

  it("PUBLISHED version refuses to change the option, and the value remains the same", async () => {
    const a = await agentInSession(false);
    await expect(
      pool.query("update ai_agent_versions set image_vision_enabled = true where id = $1", [a.version]),
    ).rejects.toThrow(/imutável/);
    const { rows } = await pool.query<{ image_vision_enabled: boolean }>(
      "select image_vision_enabled from ai_agent_versions where id = $1",
      [a.version],
    );
    expect(rows[0]!.image_vision_enabled).toBe(false);
  });
});

describe("the agent's turn", () => {
  it("option OFF: the description is not included; the image not seen warning appears, with the caption", async () => {
    const a = await agentInSession(false);
    const photo = await photoDescribed(a.session, a.conv, "quero esse");
    const { fake, prompts } = template("Recebi sua foto! Me conta o que é?");
    await shift(a.session, a.conv, photo, fake);

    expect(prompts.length, "o turno não chamou o modelo").toBeGreaterThan(0);
    const first = prompts[0]!;
    expect(first, "o agente que desligou a visão recebeu a descrição da foto").not.toContain("Tênis vermelho");
    expect(first).toContain(inPrompt(m.MARCADOR_IMAGEM_NAO_VISTA));
    expect(first, "a legenda que o cliente digitou some junto").toContain("quero esse");
    expect(first, "a imagem nativa foi ao modelo do agente que desligou a visão").not.toContain(IMAGE_NATIVE);
  });

  it("control: the same turn with the option enabled reads the description", async () => {
    const a = await agentInSession(true);
    const photo = await photoDescribed(a.session, a.conv, null);
    const { fake, prompts } = template("Que tênis bonito! Tem no 42 sim.");
    await shift(a.session, a.conv, photo, fake);

    expect(prompts[0]).toContain("Tênis vermelho");
    expect(prompts[0]).not.toContain(inPrompt(m.MARCADOR_IMAGEM_NAO_VISTA));
    expect(prompts[0], "controle: com a visão ligada, a imagem nativa vai").toContain(IMAGE_NATIVE);
  });
});
