import { randomUUID } from "node:crypto";

import type { FinishReason } from "ai";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateReplyDraft } from "@/lib/agent-engine/agent/reply-drafts";
import { loadAgentVersionConfig } from "@/lib/agent-engine/agent/agent-config";
import { createInboundTurnHandler, type InboundTurnDeps } from "@/lib/agent-engine/agent/inbound-turn";
import { crmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/crm/mcp-client";
import { llmEdgeConfigFromEnv, LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { SILENT_TURN_CORRECTION } from "@/lib/agent-engine/agent/turn-muted";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { loadEnv } from "@/lib/agent-engine/env";
import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";
import * as queue from "@/lib/agent-engine/queue/queue";
import { seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomy-fixture";


type TerminoOfProvider = Exclude<FinishReason, "interrupted">;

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
const orgsCreated: string[] = [];

const BRAND_OF_ORDER = "asked for a text for this conversation";
const TEXT_PROPOSED = "Bom dia! Posso ajudar com o seu pedido?";
const CLOSING = JSON.stringify({
  commitments: [],
  objections: [],
  next_action: null,
  rolling_summary: "t",
});

const USE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const silent = (finishReason: TerminoOfProvider = "stop") => ({
  content: [{ type: "text" as const, text: "" }],
  finishReason: { unified: finishReason, raw: undefined },
  usage: USE,
  warnings: [],
});
const text = (t: string) => ({
  content: [{ type: "text" as const, text: t }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: USE,
  warnings: [],
});
const send = (body: string) => ({
  content: [
    {
      type: "tool-call" as const,
      toolCallId: `c-${randomUUID()}`,
      toolName: "send_message",
      input: JSON.stringify({ body }),
    },
  ],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage: USE,
  warnings: [],
});

interface ScenarioOfTemplate {
  textoSolto?: boolean;
  antesDoSilencio?: () => Promise<void>;
  chamadasComFerramentas?: string[];
  finishReason?: TerminoOfProvider;
}

function template(prompts: string[], scenario: ScenarioOfTemplate) {
  return createFakeRegistry(async (options) => {
    const prompt = JSON.stringify(options.prompt);
    prompts.push(prompt);
    if (!options.tools?.length) return text(CLOSING);
    scenario.chamadasComFerramentas?.push(prompt);
    if (prompt.includes(BRAND_OF_ORDER)) return send(TEXT_PROPOSED);
    if (scenario.antesDoSilencio) await scenario.antesDoSilencio();
    const correction = JSON.stringify(SILENT_TURN_CORRECTION).slice(1, -1);
    return scenario.textoSolto && !prompt.includes(correction)
      ? text(TEXT_PROPOSED) : silent(scenario.finishReason);
  });
}

function deps(prompts: string[], scenario: ScenarioOfTemplate = {}): InboundTurnDeps {
  const environment = loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://postgres:postgres@localhost/postgres",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      SUPABASE_SERVICE_ROLE_KEY: "test-key",
    });
  const knobs = turnKnobsFromEnv(environment);
  delete knobs.stageClassifier;
  delete knobs.jailbreak;
  delete knobs.promiseSemantic;
  delete knobs.compaction;
  return {
    crmCfg: crmEdgeConfigFromEnv({
      SUPABASE_URL: "http://127.0.0.1:1",
      SUPABASE_SERVICE_ROLE_KEY: "test-key",
    }),
    llmCfg: { ...llmEdgeConfigFromEnv(environment), anthropicApiKey: "test-key" },
    knobs,
    log: createLogger(),
    clock: () => new Date(),
    embed: async () => ({ embedding: Array(1536).fill(0.1), promptTokens: 0, model: "stub" }),
    registry: template(prompts, scenario),
  };
}


async function burstOfPerson(f: {
  org: string;
  conversation: string;
  channel: string;
  contact: string;
}) {
  for (const body of ["Bom dia!", "Como posso ajudar?"])
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_at, created_at)
       values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device',now(),now())`,
      [randomUUID(), f.org, f.conversation, f.channel, f.contact, body],
    );
}


async function lastDraft(org: string, conversation: string) {
  const { rows } = await pool.query<{
    status: string;
    original_body: string | null;
    error_code: string | null;
  }>(
    `select status, original_body, error_code from ai_reply_drafts
      where organization_id=$1 and conversation_id=$2 order by created_at desc limit 1`,
    [org, conversation],
  );
  return rows[0];
}

async function fixtureAutomTica() {
  const f = await replyFixture(pool);
  orgsCreated.push(f.org);
  await pool.query(`update ai_agents set operation_mode='automatic' where id=$1`, [f.agent]);
  await pool.query(
    `insert into channel_knobs (organization_id, channel_session_id, resposta_start_hour, resposta_end_hour, allow_sunday)
     values ($1, $2, 0, 24, true)
     on conflict (organization_id, channel_session_id)
     do update set resposta_start_hour = 0, resposta_end_hour = 24, allow_sunday = true`,
    [f.org, f.channel],
  );
  return f;
}


async function shiftAutomatic(
  f: { org: string; contact: string; conversation: string; channel: string },
  prompts: string[],
  callsWithTools: string[],
) {
  const sent: string[] = [];
  const msg = randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered','Como posso ajudar?','external_device',now(),now())`,
    [msg, f.org, f.conversation, f.channel, f.contact],
  );
  const { job } = await queue.enqueueJob(pool, f.org, {
    kind: "inbound_turn",
    leadId: f.contact,
    payload: {
      conversation_id: f.conversation,
      contact_id: f.contact,
      channel_session_id: f.channel,
      inbound_message_id: msg,
      crm_event_id: randomUUID(),
    },
    maxAttempts: 1,
  });


  const { rows: claimedRows } = await pool.query<queue.JobRow>(
    `update job_queue j set status='running',locked_by='pedido',locked_at=clock_timestamp(),
       attempts=attempts+1 where organization_id=$1 and id=$2 and status='pending'
     returning j.*,j.locked_at::text claim_acquired_at`,
    [f.org, job.id],
  );
  const claimed = claimedRows[0];
  expect(claimed?.id).toBe(job.id);
  const handler = createInboundTurnHandler({
    ...deps(prompts, { chamadasComFerramentas: callsWithTools }),
    channel: () =>
      ({
        channel: "captura",
        send: async (input: { body: string }) => {
          sent.push(input.body);
          return {
            kind: "sent" as const,
            idempotencyKey: `k${sent.length}`,
            messageId: `m${sent.length}`,
          };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING", since: null }),
        capabilities: () => ({ freeformAnytime: true, serviceWindowHours: null }),
        costPerMessage: () => ({ perMessageUsdCents: 0, model: "flat" }),
      }),
    sleep: async () => {},
  });
  if (!claimed) throw new Error("O job próprio do cenário não foi adquirido.");
  await handler(claimed, pool, { workerId: "pedido" });
  await queue.completeJob(pool, claimed.id, "pedido");
  return sent;
}

beforeAll(async () => {
  await seedGov();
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

afterAll(async () => {
  try {
    if (orgsCreated.length) await pool.query(
      "delete from organizations where id=any($1::uuid[])", [orgsCreated],
    );
  } finally {
    await pool.end();
  }
});

describe("Suggest answer proposes when the automatic agent would shut down (#3281)", () => {
  it("⛔ a PERSON's outburst becomes a text proposal in the draft, and the automatic remains silent", async () => {
    const f = await fixtureAutomTica();
    await burstOfPerson(f);
    const agent = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
    if (!agent) throw new Error("O agente publicado do cenário não foi carregado.");


    const promptsDraft: string[] = [];
    await generateReplyDraft(pool, deps(promptsDraft), {
      organizationId: f.org,
      conversationId: f.conversation,
      contactId: f.contact,
      channelId: f.channel,
      agent,
    });

    const draft = await lastDraft(f.org, f.conversation);
    expect(
      draft?.original_body,
      `cliquei em Sugerir resposta e continuou vazio (status=${draft?.status}, code=${
        draft?.error_code
      }, chamadas=${promptsDraft.length}, instrucao_na_2a=${String(
        promptsDraft[1]?.includes(BRAND_OF_ORDER),
      )})`,
    ).toBe(TEXT_PROPOSED);
    expect(draft?.status, "proposta pronta não pode nascer como falha").toBe("pending");

    expect(promptsDraft[0]).not.toContain(BRAND_OF_ORDER);

    expect(promptsDraft[1]).toContain(BRAND_OF_ORDER);


    const promptsShift: string[] = [];
    const callsAutomatic: string[] = [];
    const sent = await shiftAutomatic(f, promptsShift, callsAutomatic);


    expect(callsAutomatic).toHaveLength(2);
    expect(sent, "o turno automático passou a falar sozinho").toEqual([]);
    expect(
      promptsShift.some((p) => p.includes(BRAND_OF_ORDER)),
      "a instrução do pedido humano vazou para o turno automático",
    ).toBe(false);
  });

  it("CONTROL 'nothing to reply': conversation already answered keeps the preview empty", async () => {
    const f = await fixtureAutomTica();

    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_at, created_at)
       values ($1,$2,$3,$4,$5,'text','inbound','delivered','Bom dia!','external_device',now(),now())`,
      [randomUUID(), f.org, f.conversation, f.channel, f.contact],
    );
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, body, sent_via, sent_at, created_at)
       values ($1,$2,$3,$4,$5,'text','outbound','sent','Bom dia! Como posso ajudar?','crm',now(),now())`,
      [randomUUID(), f.org, f.conversation, f.channel, f.contact],
    );
    const agent = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
    if (!agent) throw new Error("O agente publicado do cenário não foi carregado.");

    const prompts: string[] = [];
    await generateReplyDraft(pool, deps(prompts), {
      organizationId: f.org,
      conversationId: f.conversation,
      contactId: f.contact,
      channelId: f.channel,
      agent,
    });



    expect(
      prompts.some((p) => p.includes(BRAND_OF_ORDER)),
      "pediu proposta numa conversa que já foi respondida",
    ).toBe(false);
    const draft = await lastDraft(f.org, f.conversation);
    expect(draft?.original_body ?? "").toBe("");
    expect(draft?.status).toBe("failed");
    expect(draft?.error_code).toBe("no_candidate");
  });

  it("loose text uses a canonical correction and does not receive a third call", async () => {
    const f = await fixtureAutomTica();
    await burstOfPerson(f);
    const agent = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
    if (!agent) throw new Error("O agente publicado do cenário não foi carregado.");
    const prompts: string[] = [];
    const calls: string[] = [];
    await generateReplyDraft(pool, deps(prompts, {
      textoSolto: true,
      chamadasComFerramentas: calls,
    }), {
      organizationId: f.org,
      conversationId: f.conversation,
      contactId: f.contact,
      channelId: f.channel,
      agent,
    });
    expect(calls).toHaveLength(2);
    expect(prompts.some((p) => p.includes(BRAND_OF_ORDER))).toBe(false);
    expect(await lastDraft(f.org, f.conversation)).toMatchObject({
      status: "failed", original_body: "", error_code: "no_candidate",
    });
  });

  it.each<TerminoOfProvider>(["content-filter", "error", "other"])(
    "empty termination %s receives no human request or other tool call",
    async (finishReason) => {
      const f = await fixtureAutomTica();
      await burstOfPerson(f);
      const agent = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
      if (!agent) throw new Error("O agente publicado do cenário não foi carregado.");
      const prompts: string[] = [];
      const calls: string[] = [];
      await generateReplyDraft(pool, deps(prompts, {
        finishReason,
        chamadasComFerramentas: calls,
      }), {
        organizationId: f.org,
        conversationId: f.conversation,
        contactId: f.contact,
        channelId: f.channel,
        agent,
      });
      expect(calls).toHaveLength(1);
      expect(prompts.some((p) => p.includes(BRAND_OF_ORDER))).toBe(false);
      expect(await lastDraft(f.org, f.conversation)).toMatchObject({
        status: "failed", original_body: "", error_code: "no_candidate",
      });
    },
  );

  it("Exhausted budget before recovery prevents a second visit to the provider", async () => {
    const f = await fixtureAutomTica();
    await burstOfPerson(f);
    const agent = await loadAgentVersionConfig(pool, f.org, f.agent, f.version);
    if (!agent) throw new Error("O agente publicado do cenário não foi carregado.");
    const prompts: string[] = [];
    const calls: string[] = [];
    await expect(generateReplyDraft(pool, deps(prompts, {
      chamadasComFerramentas: calls,
      antesDoSilencio: async () => {


        await pool.query(`insert into ai_budgets
          (organization_id,monthly_limit_cents,enforcement_mode,enforcement_effective_at)
          values($1,1000,'bloquear',now()-interval '1 day')
          on conflict(organization_id) do update set monthly_limit_cents=1000,
            enforcement_mode='bloquear',enforcement_effective_at=excluded.enforcement_effective_at`,
          [f.org]);
        await pool.query(`insert into llm_calls
          (organization_id,purpose,provider,model,cost_cents,status)
          values($1,'fixture_budget_control','anthropic','test-model',2000,'ok')`, [f.org]);
        await pool.query(`insert into agent_inbox_items
          (organization_id,kind,severity,title,body)
          values($1,'budget_warning','warn','O gasto de IA passou do aviso','fixture')`, [f.org]);
      },
    }), {
      organizationId: f.org,
      conversationId: f.conversation,
      contactId: f.contact,
      channelId: f.channel,
      agent,
    })).rejects.toThrow(LlmBudgetExceededError);
    expect(calls).toHaveLength(1);
    expect(prompts.some((p) => p.includes(BRAND_OF_ORDER))).toBe(false);
    const refusal = await pool.query<{ n: number }>(
      "select count(*)::int n from llm_calls where organization_id=$1 and purpose='agent_preview' and error_code='orcamento_esgotado'",
      [f.org],
    );
    expect(refusal.rows).toEqual([{ n: 1 }]);
    expect(await lastDraft(f.org, f.conversation)).toMatchObject({
      status: "failed", error_code: "generation_failed",
    });
  });

});
