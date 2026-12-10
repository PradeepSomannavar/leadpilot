import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import type { IntentVerdict } from "@/lib/agent-engine/agent/intent-classifier";
import { resolveConversationTurn } from "@/lib/agent-engine/agent/resolve-turn-agent";
import type { Logger } from "@/lib/agent-engine/obs/logger";
import { enqueueJob } from "@/lib/agent-engine/queue/queue";

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ADMIN = "aaaaaaaa-0422-4000-8000-000000000001";
const MESSAGE = "meu pedido não chegou, me liga no 11 98765-4321";

const log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

function settingsOfJev(state?: "observando" | "decidindo" | "desligada", modoRouter?: "comparacao" | "sob_demanda") {
  return {
    jev: {
      ligado: true,
      aceite: { em: "2026-09-01T12:00:00.000Z", por: ADMIN },
      ...(modoRouter ? { modo_roteador: modoRouter } : {}),
      ...(state ? { tarefas: { roteador: { estado: state } } } : {}),
    },
  };
}

interface Scenario {
  org: string;
  contato: string;
  sessao: string;
  conversa: string;
  mensagem: string;
  job: string;
  agentes: { vendas: string; suporte: string; reserva: string };
}

async function agentPublished(org: string, session: string, name: string): Promise<string> {
  const [agent, version] = [randomUUID(), randomUUID()];
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, org, name],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now())`,
    [version, org, agent, session],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  return agent;
}

async function scenario(settings: unknown): Promise<Scenario> {
  const [org, contact, session, conversation, message, router] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, settings)
     values ($1, $2, 'Jev Roteador', 'Jev Roteador', $3)`,
    [org, `jev-rot-${org}`, JSON.stringify(settings)],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Lead', '+5511900000422')`,
    [contact, org],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, org, `jev-rot-${session}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'ai_handling', false)`,
    [conversation, org, contact, session],
  );
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, body, sent_via, sent_at)
     values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', $6, 'external_device', now())`,
    [message, org, conversation, session, contact, MESSAGE],
  );
  const agents = {
    vendas: await agentPublished(org, session, "Sales"),
    suporte: await agentPublished(org, session, "Suporte"),
    reserva: await agentPublished(org, session, "Reserva"),
  };
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, is_active, fallback_agent_id, config)
     values ($1, $2, 'Roteador do Jev', $3, true, $4, '{"min_confidence": 0.6}')`,
    [router, org, session, agents.reserva],
  );
  for (const [position, intention, description, agent] of [
    [0, "vendas", "Quer comprar", agents.vendas],
    [1, "orcamento", "Quer saber o preço", agents.vendas],
    [2, "suporte", "Tem um problema com um pedido", agents.suporte],
  ] as const) {
    await pool.query(
      `insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description, examples, position)
       values ($1, $2, $3, $4, $5, '{}', $6)`,
      [org, router, agent, intention, description, position],
    );
  }
  const { job } = await enqueueJob(pool, org, {
    kind: "inbound_turn",
    leadId: contact,
    payload: {
      conversation_id: conversation,
      contact_id: contact,
      channel_session_id: session,
      inbound_message_id: message,
      crm_event_id: randomUUID(),
    },
    maxAttempts: 1,
  });
  return { org, contato: contact, sessao: session, conversa: conversation, mensagem: message, job: job.id, agentes: agents };
}

interface Order {
  state: unknown;
  questions: Record<string, { type: string; criteria: Record<string, string> }>;
}

function jevDouble(choice: string, opts: { segurar?: Promise<void>; nuncaResponde?: boolean } = {}) {
  const requests: Order[] = [];
  return {
    pedidos: requests,
    deps: {
      buscarChave: async () => "tsk_duble_do_teste",
      baseUrl: "https://jev.duble.test",
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        requests.push(JSON.parse(String(init?.body)) as Order);
        if (opts.nuncaResponde) {
          return new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new DOMException("teto", "AbortError"))),
          );
        }
        await opts.segurar;
        return new Response(
          JSON.stringify({
            model: "jev-1.13.0",
            answers: {
              roteador: { type: "choice", choice: choice, probabilities: { [choice]: 0.92 }, confidence: 0.85 },
            },
            usage: { input_tokens: 380, output_tokens: 3 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    },
  };
}


const iaOfAlways = (verdict: IntentVerdict | null) => vi.fn(async () => verdict);

function shift(c: Scenario, deps: { classifyIntent: ReturnType<typeof iaOfAlways>; jev: ReturnType<typeof jevDouble>["deps"] }) {
  return resolveConversationTurn(
    pool,
    {} as never,
    {
      tenantId: c.org,
      leadId: c.contato,
      jobId: c.job,
      conversationId: c.conversa,
      channelSessionId: c.sessao,
      inbound: true,
    },
    { log, classifyIntent: deps.classifyIntent as never, jev: deps.jev },
  );
}

function shiftWithIaOfAlways(c: Scenario, deps: { classifyIntent: ReturnType<typeof iaOfAlways>; jev: ReturnType<typeof jevDouble>["deps"] }) {
  return resolveConversationTurn(
    pool,
    { anthropicApiKey: "chave-da-instalacao-de-teste" } as never,
    {
      tenantId: c.org,
      leadId: c.contato,
      jobId: c.job,
      conversationId: c.conversa,
      channelSessionId: c.sessao,
      inbound: true,
    },
    { log, classifyIntent: deps.classifyIntent as never, jev: deps.jev },
  );
}

async function observations(org: string) {
  const { rows } = await pool.query(
    `select tarefa, estado, conversation_id, message_id, job_id, rotulo_jev, rotulo_atual, concordou,
            probabilidade_jev::float8 as probabilidade_jev, modelo
       from jev_observacoes where organization_id = $1`,
    [org],
  );
  return rows;
}

async function callsOfJev(org: string) {
  const { rows } = await pool.query(
    `select purpose, provider, model, status, origem_da_escolha, job_id, contact_id, input_tokens,
            cost_cents::float8 as cost_cents
       from llm_calls where organization_id = $1 and provider = 'typesafe'`,
    [org],
  );
  return rows;
}


async function waitObservation(org: string) {
  await vi.waitFor(async () => expect(await observations(org)).toHaveLength(1), { timeout: 5_000, interval: 50 });
  return observations(org);
}

afterAll(() => pool.end());

describe("Jev on the router, along the way", () => {
  it("observing: the turn DOES NOT wait for Jev, the usual AI applies, and the pair is recorded when they respond", async () => {
    const c = await scenario(settingsOfJev());
    let release!: () => void;
    const jev = jevDouble("suporte", { segurar: new Promise<void>((r) => (release = r)) });



    const r = await shift(c, { classifyIntent: iaOfAlways({ intentName: "vendas", confidence: 0.9 }), jev: jev.deps });
    expect(r.outcome).toBe("classified");
    expect(r.config?.agentId).toBe(c.agentes.vendas);

    expect(jev.pedidos).toHaveLength(1);
    expect(await observations(c.org)).toEqual([]);


    const request = jev.pedidos[0]!;
    expect(Object.keys(request.questions)).toEqual(["roteador"]);
    expect(Object.keys(request.questions.roteador!.criteria)).toEqual(["vendas", "orcamento", "suporte", "none"]);
    expect(String(request.state)).toContain("meu pedido não chegou");
    expect(String(request.state)).not.toContain("98765-4321");

    release();
    expect(await waitObservation(c.org)).toEqual([
      {
        tarefa: "roteador",
        estado: "observando",
        conversation_id: c.conversa,
        message_id: c.mensagem,
        job_id: c.job,
        rotulo_jev: c.agentes.suporte,
        rotulo_atual: c.agentes.vendas,
        concordou: false,
        probabilidade_jev: 0.92,
        modelo: "jev-1.13.0",
      },
    ]);
    const [cost] = await callsOfJev(c.org);
    expect(cost).toMatchObject({
      purpose: "intent_router",
      model: "typesafe/jev-1.13.0",
      status: "ok",
      origem_da_escolha: "jev_observacao",
      job_id: c.job,
      contact_id: c.contato,
      input_tokens: 380,
    });

    expect(cost!.cost_cents).toBeGreaterThan(0);
    expect(cost!.cost_cents).toBeLessThan(0.01);
  });

  it("agreement is the SAME AGENT: different intentions that lead to the same agent agree", async () => {
    const c = await scenario(settingsOfJev());
    const jev = jevDouble("orcamento");
    await shift(c, { classifyIntent: iaOfAlways({ intentName: "vendas", confidence: 0.9 }), jev: jev.deps });
    const [obs] = await waitObservation(c.org);
    expect(obs).toMatchObject({ rotulo_jev: c.agentes.vendas, rotulo_atual: c.agentes.vendas, concordou: true });
  });

  it("deciding: Jev's choice is worth it, and the cost line says he decided", async () => {
    const c = await scenario(settingsOfJev("decidindo"));
    const jev = jevDouble("suporte");
    const r = await shift(c, { classifyIntent: iaOfAlways({ intentName: "vendas", confidence: 0.95 }), jev: jev.deps });
    expect(r.outcome).toBe("classified");
    expect(r.config?.agentId).toBe(c.agentes.suporte);
    expect(r.intentName).toBe("suporte");
    expect(r.confidence).toBeCloseTo(0.92);
    const [obs] = await waitObservation(c.org);
    expect(obs).toMatchObject({ estado: "decidindo", rotulo_jev: c.agentes.suporte, rotulo_atual: c.agentes.vendas });
    expect(await callsOfJev(c.org)).toEqual([expect.objectContaining({ origem_da_escolha: "jev" })]);
  });

  it("on demand: real shift chooses Jev without consulting the conventional classifier", async () => {
    const c = await scenario(settingsOfJev("decidindo", "sob_demanda"));
    const jev = jevDouble("suporte");
    const ia = iaOfAlways({ intentName: "vendas", confidence: 0.99 });
    const r = await shiftWithIaOfAlways(c, { classifyIntent: ia, jev: jev.deps });
    expect(r.config?.agentId).toBe(c.agentes.suporte);
    expect(ia).not.toHaveBeenCalled();
    const { rows } = await pool.query(
      `select modo, origem, motivo_reserva, custo_tradicional_cents::float8 as custo_tradicional_cents
       from public.jev_router_decisions where organization_id=$1 and message_id=$2`,
      [c.org, c.mensagem],
    );
    expect(rows).toEqual([expect.objectContaining({ modo: "jev_sob_demanda", origem: "jev",
      motivo_reserva: null, custo_tradicional_cents: 0 })]);
  });

  it("on demand: Jev failure triggers and records traditional reservation once", async () => {
    const c = await scenario(settingsOfJev("decidindo", "sob_demanda"));
    const ia = iaOfAlways({ intentName: "vendas", confidence: 0.95 });
    const r = await shiftWithIaOfAlways(c, { classifyIntent: ia, jev: jevDouble("suporte", { nuncaResponde: true }).deps });
    expect(r.config?.agentId).toBe(c.agentes.vendas);
    expect(ia).toHaveBeenCalledOnce();
    const { rows } = await pool.query(
      `select modo, origem, motivo_reserva from public.jev_router_decisions
       where organization_id=$1 and message_id=$2`,
      [c.org, c.mensagem],
    );
    expect(rows).toEqual([expect.objectContaining({ modo: "jev_sob_demanda", origem: "reserva", motivo_reserva: "falha_jev" })]);
  });

  it("on demand in a company WITHOUT the usual AI (decision B): the mode does not turn on, the usual AI is asked, and without it, today's rule applies", async () => {

    const c = await scenario(settingsOfJev("decidindo", "sob_demanda"));
    const ia = iaOfAlways(null);
    const r = await shift(c, { classifyIntent: ia, jev: jevDouble("suporte").deps });
    expect(ia).toHaveBeenCalledOnce();
    expect(r.outcome).toBe("classifier_failed");
    expect(r.config?.agentId).toBe(c.agentes.reserva);
    const { rows } = await pool.query(
      `select modo, origem from public.jev_router_decisions where organization_id=$1 and message_id=$2`,
      [c.org, c.mensagem],
    );
    expect(rows).toEqual([expect.objectContaining({ modo: "jev_comparacao", origem: "tradicional" })]);

    await waitObservation(c.org);
  });

  it("deciding, and Jev goes over the ceiling: the usual AI covers, and the shift waits at most for his ceiling", async () => {
    const c = await scenario(settingsOfJev("decidindo"));
    const jev = jevDouble("suporte", { nuncaResponde: true });
    const start = Date.now();
    const r = await shift(c, { classifyIntent: iaOfAlways({ intentName: "vendas", confidence: 0.95 }), jev: jev.deps });
    const waited = Date.now() - start;
    expect(r.config?.agentId).toBe(c.agentes.vendas);

    expect(waited).toBeLessThan(3_000);
    expect(await observations(c.org)).toEqual([]);
  });

  it("R2 — without the usual AI, today's rule (the reserve one) applies, NEVER Jev, even if he decides", async () => {
    const c = await scenario(settingsOfJev("decidindo"));
    const jev = jevDouble("suporte");
    const r = await shift(c, { classifyIntent: iaOfAlways(null), jev: jev.deps });
    expect(r.outcome).toBe("classifier_failed");
    expect(r.config?.agentId).toBe(c.agentes.reserva);

    const [obs] = await waitObservation(c.org);
    expect(obs).toMatchObject({ rotulo_jev: c.agentes.suporte, rotulo_atual: null, concordou: null });
    expect(await callsOfJev(c.org)).toEqual([expect.objectContaining({ origem_da_escolha: "jev_observacao" })]);
  });

  it("R2 with the agent from before: continue with him, and Jev deciding not to change him", async () => {
    const c = await scenario(settingsOfJev("decidindo"));
    await pool.query(
      `update conversations set active_ai_agent_id = $1, active_intent = 'vendas' where organization_id = $2 and id = $3`,
      [c.agentes.vendas, c.org, c.conversa],
    );
    const jev = jevDouble("suporte");
    const r = await shift(c, { classifyIntent: iaOfAlways(null), jev: jev.deps });
    expect(r.outcome).toBe("sticky");
    expect(r.config?.agentId).toBe(c.agentes.vendas);
  });

  it("Jev disconnected from the company: nothing goes out to the network, and nothing is recorded", async () => {
    const c = await scenario({});
    const jev = jevDouble("suporte");
    const r = await shift(c, { classifyIntent: iaOfAlways({ intentName: "vendas", confidence: 0.9 }), jev: jev.deps });
    expect(r.config?.agentId).toBe(c.agentes.vendas);
    expect(jev.pedidos).toEqual([]);
    expect(await callsOfJev(c.org)).toEqual([]);
  });

  it("the retry of the job on the SAME message does not count double in agreement — but the cost, which was incurred, counts", async () => {
    const c = await scenario(settingsOfJev());
    const ia = iaOfAlways({ intentName: "vendas", confidence: 0.9 });
    await shift(c, { classifyIntent: ia, jev: jevDouble("suporte").deps });
    await waitObservation(c.org);
    await shift(c, { classifyIntent: ia, jev: jevDouble("vendas").deps });
    await vi.waitFor(async () => expect(await callsOfJev(c.org)).toHaveLength(2), { timeout: 5_000, interval: 50 });

    expect(await observations(c.org)).toEqual([expect.objectContaining({ rotulo_jev: c.agentes.suporte })]);
  });
});


describe("the router window is valid for the usual AI; Jev's history awaits TypeSafe (DEC-012, choose 2)", () => {
  it("the usual AI receives the window, without messages from another conversation or organization; Jev, even with a recorded history acceptance, only the message", async () => {
    const config = settingsOfJev("decidindo");
    const c = await scenario({ jev: { ...config.jev, contexto_roteador: { em: "2026-09-29T12:00:00.000Z", por: ADMIN, versao: 1 } } });
    const other = await scenario(settingsOfJev());
    const otherConversation = randomUUID();
    const otherContact = randomUUID();
    await pool.query("insert into contacts (id, organization_id, name, phone_number) values ($1,$2,'Outro contato',$3)",
      [otherContact, c.org, "+5511900000423"]);
    await pool.query(`insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ($1, $2, $3, $4, 'ai_handling', false)`, [otherConversation, c.org, otherContact, c.sessao]);
    async function previous(target: Scenario, body: string, seconds: number, direction = "outbound") {
      await pool.query(`insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
        type, direction, status, body, sent_via, sent_at)
        values ($1,$2,$3,$4,$5,'text',$6,'delivered',$7,'external_device',now() - $8 * interval '1 second')`,
        [randomUUID(), target.org, target.conversa, target.sessao, target.contato, direction, body, seconds]);
    }
    await previous(other, "segredo de outra empresa", 1);
    await previous({ ...c, conversa: otherConversation, contato: otherContact }, "segredo de outra conversa", 1);
    await previous(c, "velha demais", 60);
    await previous(c, "Quero comprar", 50, "inbound");
    await previous(c, "Prefere a primeira ou a segunda?", 40);
    await previous(c, "meu e-mail é cliente@example.com", 30, "inbound");
    await previous(c, "Confirmar a primeira opção?", 20);
    await pool.query("update messages set body='a primeira' where id=$1", [c.mensagem]);
    const jev = jevDouble("vendas");
    const ia = iaOfAlways({ intentName: "vendas", confidence: 0.95 });
    const result = await shift(c, { classifyIntent: ia, jev: jev.deps });
    expect(result.config?.agentId).toBe(c.agentes.vendas);
    const input = (ia.mock.calls[0] as unknown as [unknown, unknown, { recentMessages: Array<{ direction: string; body: string }> }])[2];
    expect(input.recentMessages.map((m) => m.body)).toEqual([
      "Quero comprar", "Prefere a primeira ou a segunda?", "meu e-mail é cliente@example.com", "Confirmar a primeira opção?",
    ]);
    expect(jev.pedidos[0]!.state).toBe("a primeira");
    await waitObservation(c.org);
  });
});
