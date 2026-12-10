import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

const ORG = "ee0d0601-0000-4000-8000-000000000001";
const CONTACT = "ee0d0601-0000-4000-8000-000000000002";
const SESSION = "ee0d0601-0000-4000-8000-000000000003";
const CONV = "ee0d0601-0000-4000-8000-000000000004";


const SESSION_CASES = "ee0d0601-0000-4000-8000-000000000005";
const AGENT_CASES = "ee0d0601-0000-4000-8000-000000000006";
const VERSION_CASES = "ee0d0601-0000-4000-8000-000000000007";
const SESSION_VETO = "ee0d0601-0000-4000-8000-000000000008";
const AGENT_VETO = "ee0d0601-0000-4000-8000-000000000009";
const VERSION_VETO = "ee0d0601-0000-4000-8000-00000000000a";


const SESSION_VETO_CASES = "ee0d0601-0000-4000-8000-00000000000b";
const AGENT_VETO_CASES = "ee0d0601-0000-4000-8000-00000000000c";
const VERSION_VETO_CASES = "ee0d0601-0000-4000-8000-00000000000d";
const BRAND_OF_CORRECTION = "Este turno terminou SEM nenhuma mensagem ao cliente";

type Modules = {
  createInboundTurnHandler: typeof InboundTurn.createInboundTurnHandler;
  queue: typeof Queue;
  createLogger: typeof ObsLogger.createLogger;
  createFakeRegistry: typeof Providers.createFakeRegistry;
};
let m: Modules;

let sent: string[] = [];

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

const cut = (t: string) => ({
  content: [{ type: "text" as const, text: t }],
  finishReason: { unified: "length" as const, raw: undefined },
  usage: USE,
  warnings: [],
});
const CLOSING = JSON.stringify({ commitments: [], objections: [], next_action: null, rolling_summary: "t" });

type Response = ReturnType<typeof text> | ReturnType<typeof send> | ReturnType<typeof cut>;


function template(script: Response[]) {
  const prompts: string[] = [];
  const fake = async (options: { prompt: unknown }) => {
    prompts.push(JSON.stringify(options.prompt));
    return script[prompts.length - 1] ?? text(CLOSING);
  };
  return { fake, prompts };
}

async function shift(
  fake: ReturnType<typeof template>["fake"],
  opts: { sessao?: string; conversa?: string } = {},
): Promise<void> {
  const session = opts.sessao ?? SESSION;
  const conversation = opts.conversa ?? CONV;
  if (conversation !== CONV) {

    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1,$2,$3,$4,'ai_handling',false) on conflict (id) do nothing`,
      [conversation, ORG, CONTACT, session],
    );
  }
  const msg = crypto.randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at, created_at)
     values ($1,$2,$3,$4,$5,'text','inbound','delivered',$6,'external_device',now(),now())`,
    [msg, ORG, conversation, session, CONTACT, "Juan Pérez, barrio Centro, portón verde, a las 12"],
  );
  const { job } = await m.queue.enqueueJob(pool, ORG, {
    kind: "inbound_turn",
    leadId: CONTACT,
    payload: {
      conversation_id: conversation,
      contact_id: CONTACT,
      channel_session_id: session,
      inbound_message_id: msg,
      crm_event_id: crypto.randomUUID(),
    },
    maxAttempts: 1,
  });
  const [claimed] = await m.queue.claimJobs(pool, { workerId: "mudo", maxConcurrency: 1 });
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
        send: async (input: { body: string }) => {
          sent.push(input.body);
          return { kind: "sent" as const, idempotencyKey: `k${sent.length}`, messageId: `m${sent.length}` };
        },
        sessionHealth: async () => ({ healthy: true, status: "WORKING" }),
        capabilities: () => ({ freeform: true, media: true, audio: true }),
        costPerMessage: () => ({ currency: "BRL", cents: 0 }),
      }) as never,
    clock: () => new Date("2026-07-28T18:00:00Z"),
    sleep: async () => {},
  });
  await handler(claimed!, pool, { workerId: "mudo" });
  await m.queue.completeJob(pool, claimed!.id, "mudo");
}


async function countCases(conversation: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from agent_cases where organization_id = $1 and conversation_id = $2`,
    [ORG, conversation],
  );
  return rows[0]?.n ?? 0;
}

beforeAll(async () => {
  m = {
    createInboundTurnHandler: (await import("@/lib/agent-engine/agent/inbound-turn")).createInboundTurnHandler,
    queue: await import("@/lib/agent-engine/queue/queue"),
    createLogger: (await import("@/lib/agent-engine/obs/logger")).createLogger,
    createFakeRegistry: (await import("@/lib/agent-engine/edge/llm/providers")).createFakeRegistry,
  };
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1,'turno-mudo','Turno Mudo','Turno Mudo') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'turno-mudo-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'turno-mudo-casos-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION_CASES, ORG],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, 'Agente com casos', 'system') on conflict (id) do nothing`,
    [AGENT_CASES, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, cases_enabled)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published', true)
     on conflict (id) do nothing`,
    [VERSION_CASES, ORG, AGENT_CASES, SESSION_CASES],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [
    VERSION_CASES,
    AGENT_CASES,
  ]);


  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'turno-mudo-veto-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION_VETO, ORG],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, 'Agente com agenda', 'system') on conflict (id) do nothing`,
    [AGENT_VETO, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, tool_ids)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published', array['crm_reschedule_appointment'])`,
    [VERSION_VETO, ORG, AGENT_VETO, SESSION_VETO],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [
    VERSION_VETO,
    AGENT_VETO,
  ]);
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1,$2,'turno-mudo-veto-casos-session','WORKING','\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION_VETO_CASES, ORG],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt)
     values ($1, $2, 'Agente com agenda e casos', 'system') on conflict (id) do nothing`,
    [AGENT_VETO_CASES, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions
       (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, tool_ids, cases_enabled)
     values ($1, $2, $3, 1, 'system', 'anthropic', 'claude-sonnet-4-6', $4, 'published', array['crm_reschedule_appointment'], true)`,
    [VERSION_VETO_CASES, ORG, AGENT_VETO_CASES, SESSION_VETO_CASES],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [
    VERSION_VETO_CASES,
    AGENT_VETO_CASES,
  ]);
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
  await pool.query("delete from send_ledger where organization_id = $1", [ORG]);
  await pool.query("delete from messages where organization_id = $1", [ORG]);
  await pool.query("delete from job_queue where organization_id = $1", [ORG]);
  await pool.query("delete from event_log where organization_id = $1", [ORG]);
  await pool.query("delete from conversations where organization_id = $1", [ORG]);
  await pool.query("delete from contacts where organization_id = $1", [ORG]);
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1,$2,'Cliente de teste','+5511900000601')`,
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

describe("the response shift that ended without a message to the customer", () => {
  it("⭐ loose text: the 2nd call takes the correction and the response goes out to the customer", async () => {
    const { fake, prompts } = template([
      text("¿Me pasás tu apellido completo?"),
      send("¿Me pasás tu apellido completo? 😊"),
      text("listo"),
    ]);
    await shift(fake);

    expect(sent, "o cliente ficou sem resposta depois de mandar os dados").toEqual([
      "¿Me pasás tu apellido completo? 😊",
    ]);
    expect(prompts[1], "a 2ª chamada não levou o pedido de correção").toContain(BRAND_OF_CORRECTION);
    expect(prompts[0]).not.toContain(BRAND_OF_CORRECTION);
  });

  it("control: the shift that has already been sent does not receive corrections or additional calls", async () => {
    const { fake, prompts } = template([send("¡Listo! Tu pedido quedó confirmado ✅"), text("ok")]);
    await shift(fake);

    expect(sent).toEqual(["¡Listo! Tu pedido quedó confirmado ✅"]);

    expect(prompts).toHaveLength(3);
    expect(prompts.some((p) => p.includes(BRAND_OF_CORRECTION))).toBe(false);
  });

  it("the silence that insists receives A correction - never a bond", async () => {
    const { fake, prompts } = template([text("(nada a dizer)"), text("(continuo sem nada a dizer)")]);
    await shift(fake);

    expect(sent).toEqual([]);

    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain(BRAND_OF_CORRECTION);
  });

  it("⭐ veto + loose text: attempt vetoed, nothing delivered, correction recovers", async () => {
    const { fake, prompts } = template([
      send("Seu agendamento está confirmado para amanhã às 9h"),
      text("(reformulo mas acabo em texto solto)"),
      send("Combinado! Até logo 😊"),
    ]);
    await shift(fake, { sessao: SESSION_VETO, conversa: crypto.randomUUID() });

    expect(
      sent,
      "a confirmação passou sem veto — o agenda_stall não estava armado (fixture de agente com agenda)",
    ).toEqual(["Combinado! Até logo 😊"]);

    expect(prompts[1], "o veto não voltou como ensino na chamada seguinte").toContain(
      "NESTE turno",
    );

    expect(
      prompts[2],
      "tentativa vetada não entregou nada: a correção do turno mudo não foi pedida",
    ).toContain(BRAND_OF_CORRECTION);
  });

  it("⭐ irrevocable veto (opt-out) + loose text: DOES NOT ask for corrections or extra model calls", async () => {
    await pool.query(`update contacts set is_blocked = true where organization_id = $1 and id = $2`, [
      ORG,
      CONTACT,
    ]);
    const { fake, prompts } = template([
      send("Ok, você foi removido da nossa lista."),
      text("(o envio foi vetado; encerro)"),


    ]);
    await shift(fake);

    expect(sent, "mensagem saiu para um contato que pediu para sair").toEqual([]);
    expect(
      prompts.some((p) => p.includes(BRAND_OF_CORRECTION)),
      "veto irrevogável pediu a correção do turno mudo — o motor mandou tentar de novo o que o stop proíbe",
    ).toBe(false);

    expect(prompts).toHaveLength(3);
  });

  it("⭐ deliberate silence does NOT open a human case (#2938)", async () => {


    const { fake } = template([text("(nada a dizer)"), text("(decidi não responder)")]);
    const conversation = crypto.randomUUID();
    await shift(fake, { sessao: SESSION_CASES, conversa: conversation });

    expect(sent).toEqual([]);
    expect(
      await countCases(conversation),
      "silêncio autorizado pela correção virou caso humano à toa",
    ).toBe(0);
  });

  it("⭐ truncated output (length) without sending opens case for the team", async () => {


    const { fake } = template([cut("Claro, o seu pedido fica"), text("(nada)")]);
    const conversation = crypto.randomUUID();
    await shift(fake, { sessao: SESSION_CASES, conversa: conversation });

    expect(sent).toEqual([]);
    expect(await countCases(conversation), "truncamento sem envio não virou caso").toBe(1);
  });

  it("Truncated output in a session WITHOUT connected cases does not open a case (casesEnabled ruler)", async () => {


    const { fake } = template([cut("Claro, o seu pedido fica"), text("(nada)")]);
    await shift(fake);

    expect(sent).toEqual([]);
    expect(await countCases(CONV), "caso abriu com casos desligados").toBe(0);
  });

  it("⭐ veto that is repeated in the correction: the model wanted to respond, nothing came out — open case", async () => {
    const { fake, prompts } = template([
      send("Seu agendamento está confirmado para amanhã às 9h"),
      text("(o envio foi barrado; encerro)"),
      send("Pronto, confirmado para amanhã às 9h!"),
      text("(barrado de novo)"),
    ]);
    const conversation = crypto.randomUUID();
    await shift(fake, { sessao: SESSION_VETO_CASES, conversa: conversation });

    expect(sent, "a confirmação passou sem veto — o agenda_stall não estava armado").toEqual([]);
    expect(prompts[2], "a correção do turno mudo não foi pedida").toContain(BRAND_OF_CORRECTION);
    expect(await countCases(conversation), "o cliente ficou sem resposta e ninguém do time soube").toBe(1);
  });

  it("control: veto and then silence CHOSEN in correction does not open case (#2938)", async () => {
    const { fake, prompts } = template([
      send("Seu agendamento está confirmado para amanhã às 9h"),
      text("(o envio foi barrado; encerro)"),
      text("(decidi não responder)"),
    ]);
    const conversation = crypto.randomUUID();
    await shift(fake, { sessao: SESSION_VETO_CASES, conversa: conversation });

    expect(sent).toEqual([]);
    expect(prompts[2]).toContain(BRAND_OF_CORRECTION);
    expect(
      await countCases(conversation),
      "a correção não tentou enviar: o silêncio foi escolha, não falha",
    ).toBe(0);
  });

  it("the correction that ALSO truncates is a sign of failure — open case", async () => {


    const { fake } = template([text("(nada a dizer)"), cut("(tentei corrigir mas a resposta cortou")]);
    const conversation = crypto.randomUUID();
    await shift(fake, { sessao: SESSION_CASES, conversa: conversation });

    expect(sent).toEqual([]);
    expect(await countCases(conversation), "correção truncada não virou caso").toBe(1);
  });
});
