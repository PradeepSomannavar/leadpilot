import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { emitVetoActivity, vetoReason } from "@/lib/leads/veto-activity";

if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "0072aaaa-0000-4000-8000-000000000001";
const PIPE = "0072aaaa-3333-4000-8000-000000000001";
const STAGE = "0072aaaa-4444-4000-8000-000000000001";
const AGENT = "0072aaaa-2222-4000-8000-000000000001";
const SESSION = "0072aaaa-9999-4000-8000-000000000001";
const CONTACT_WITH_LEAD = "0072aaaa-7777-4000-8000-000000000001";
const CONTACT_WITHOUT_LEAD = "0072aaaa-7777-4000-8000-000000000002";
const LEAD = "0072aaaa-5555-4000-8000-000000000001";

async function newTrace(contactId: string, gate: string, code: string): Promise<string> {


  const { rows: jobs } = await pool.query<{ id: string }>(
    `insert into job_queue (organization_id, contact_id, kind, payload)
     values ($1, $2, 'inbound_turn', '{}'::jsonb) returning id`,
    [ORG, contactId],
  );
  const { rows } = await pool.query<{ id: string }>(
    `insert into before_send_traces
       (organization_id, job_id, contact_id, channel_session_id, trace, vetoed_gate, vetoed_code)
     values ($1, $2, $3, $4, '[]'::jsonb, $5, $6)
     returning id`,
    [ORG, jobs[0]!.id, contactId, SESSION, gate, code],
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  await pool.query(`
    insert into organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'org-0072', 'Org 0072', 'Org 0072') on conflict (id) do nothing;

    insert into ai_agents (id, organization_id, name, system_prompt)
    values ('${AGENT}', '${ORG}', 'Bot veto', 'p') on conflict (id) do nothing;

    -- Criar organização provisiona um pipeline default automaticamente; inserir
    -- outro com is_default=true bate em uniq_crm_pipelines_org_default. Usa-se o
    -- que existe — é também o cenário real de qualquer tenant.
    insert into crm_pipelines (id, organization_id, name, slug, is_default)
    values ('${PIPE}', '${ORG}', 'Pipeline 0072', 'pipeline-0072', false) on conflict do nothing;

    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
    values ('${STAGE}', '${ORG}', '${PIPE}', 'Etapa', 'etapa', 1000) on conflict (id) do nothing;

    insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
    values ('${SESSION}', '${ORG}', 'sessao-0072', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing;

    insert into contacts (id, organization_id, name, display_name) values
      ('${CONTACT_WITH_LEAD}', '${ORG}', 'Com negócio', 'Com negócio'),
      ('${CONTACT_WITHOUT_LEAD}', '${ORG}', 'Sem negócio', 'Sem negócio')
    on conflict (id) do nothing;

    insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id, status)
    values ('${LEAD}', '${ORG}', '${PIPE}', '${STAGE}', 'Negócio do veto', '${CONTACT_WITH_LEAD}', 'open')
    on conflict (id) do nothing;
  `);
});

afterAll(async () => {
  await pool.end();
});

describe("veto becomes activity in the right business", () => {
  it("with identified agent: actor 'ai' with trace as ballast", async () => {
    const traceId = await newTrace(CONTACT_WITH_LEAD, "stop", "opted_out");
    const r = await emitVetoActivity({
      pool,
      organizationId: ORG,
      contactId: CONTACT_WITH_LEAD,
      traceId,
      gate: "stop",
      code: "opted_out",
      agentId: AGENT,
    });
    expect(r.routed).toBe(true);

    const { rows } = await pool.query(
      `select actor_kind, actor_agent_id, reason, source_module, source_id,
              evidence->'trace_ids'->>0 as trace_no_lastro
         from crm_lead_activities
        where lead_id = $1 and type = 'send_vetoed'
        order by performed_at desc limit 1`,
      [LEAD],
    );
    expect(rows[0]).toMatchObject({
      actor_kind: "ai",
      actor_agent_id: AGENT,
      source_module: "agent_guardrails",
      source_id: traceId,
      trace_no_lastro: traceId,
      reason: "Didn't send: the contact asked to stop receiving messages",
    });
  });



  it("without agent: enters as 'system', and the decision is not lost", async () => {
    const traceId = await newTrace(CONTACT_WITH_LEAD, "window", "outside_window");
    await emitVetoActivity({
      pool,
      organizationId: ORG,
      contactId: CONTACT_WITH_LEAD,
      traceId,
      gate: "window",
      code: "outside_window",
    });
    const { rows } = await pool.query(
      `select actor_kind, actor_agent_id, reason from crm_lead_activities
        where lead_id = $1 and payload->>'gate' = 'window' order by performed_at desc limit 1`,
      [LEAD],
    );
    expect(rows[0]).toMatchObject({
      actor_kind: "system",
      actor_agent_id: null,
      reason: "Didn't send: outside the allowed time window",
    });
  });
});



describe("commercial veto writes the text and the excerpt on the line", () => {
  it("payload takes barred_text and excerpt; the reason cites the excerpt", async () => {
    const traceId = await newTrace(CONTACT_WITH_LEAD, "commercial_restriction", "commercial_requires_human");
    const r = await emitVetoActivity({
      pool,
      organizationId: ORG,
      contactId: CONTACT_WITH_LEAD,
      traceId,
      gate: "commercial_restriction",
      code: "commercial_requires_human",
      agentId: AGENT,
      textoBarrado: "Fica sem custo nenhum",
      trecho: "custo",
    });
    expect(r.routed).toBe(true);
    const { rows } = await pool.query(
      `select reason, payload->>'texto_barrado' as texto, payload->>'trecho' as trecho
         from crm_lead_activities
        where lead_id = $1 and source_id = $2 and type = 'send_vetoed'`,
      [LEAD, traceId],
    );
    expect(rows[0]).toEqual({
      reason: 'I didn\'t send it: the message touched on amounts or negotiation, which are only handled by the team (the text had "custo")',
      texto: "Fica sem custo nenhum",
      trecho: "custo",
    });
  });

  it("without text or excerpt, the keys do not exist in the payload", async () => {
    const traceId = await newTrace(CONTACT_WITH_LEAD, "stop", "opted_out");
    await emitVetoActivity({
      pool,
      organizationId: ORG,
      contactId: CONTACT_WITH_LEAD,
      traceId,
      gate: "stop",
      code: "opted_out",
      agentId: AGENT,
    });
    const { rows } = await pool.query(
      `select payload ? 'texto_barrado' as tem_texto, payload ? 'trecho' as tem_trecho
         from crm_lead_activities where lead_id = $1 and source_id = $2`,
      [LEAD, traceId],
    );
    expect(rows[0]).toEqual({ tem_texto: false, tem_trecho: false });
  });
});

describe("veto with no deal to hang", () => {
  it("goes to the event_log, NOT someone else's card", async () => {
    const traceId = await newTrace(CONTACT_WITHOUT_LEAD, "pacing", "rate_limited");
    const r = await emitVetoActivity({
      pool,
      organizationId: ORG,
      contactId: CONTACT_WITHOUT_LEAD,
      traceId,
      gate: "pacing",
      code: "rate_limited",
      agentId: AGENT,
    });
    expect(r).toEqual({ routed: false, reason: "no_open_lead" });

    const { rows } = await pool.query(
      `select payload->>'reason' as motivo, payload->>'activity_type' as tipo,
              -- O ponteiro de origem no metadata do unrouted é source_id (campo
              -- canônico do emissor genérico), não um trace_id só do veto.
              metadata->>'source_id' as trace
         from event_log
        where organization_id = $1 and event_type = 'agent.activity_unrouted'
          and entity_id = $2
        order by created_at desc limit 1`,
      [ORG, CONTACT_WITHOUT_LEAD],
    );
    expect(rows[0]).toMatchObject({
      motivo: "no_open_lead",
      tipo: "send_vetoed",
      trace: traceId,
    });


    const { rows: leak } = await pool.query(
      `select count(*)::int as n from crm_lead_activities
        where lead_id = $1 and payload->>'gate' = 'pacing'`,
      [LEAD],
    );
    expect(leak[0]!.n).toBe(0);
  });
});

describe("vetoReason", () => {
  it("translates known gates into people's language", () => {
    expect(vetoReason("stop", "opted_out")).toContain("asked to stop");
    expect(vetoReason("budget", "exhausted")).toContain("budget");
  });

  it("unknown gate does not become an empty line — shows the rule and code", () => {
    expect(vetoReason("gate_novo", "cod_x")).toBe(
      'I didn\'t send it: blocked by the rule "gate_novo" (cod_x)',
    );
  });
});
