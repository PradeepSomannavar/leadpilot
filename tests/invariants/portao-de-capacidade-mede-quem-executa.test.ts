import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { drainTick } from "@/lib/agent-engine/edge/crm/drain";
import { createLogger } from "@/lib/agent-engine/obs/logger";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});
const log = createLogger();

const ORG = "cca00000-0000-4000-8000-000000000001";
const CONTACT = "cca00000-0000-4000-8000-000000000002";

const DRAIN_KNOBS = {
  batchSize: 20,
  intervalMs: 100,
  idleIntervalMs: 100,
  debounceMs: 0,
  reapTimeoutMs: 300_000,
};


interface Scenario {
  session: string;
  conv: string;
  msg: string;
}

let seq = 0;
function nextId(): string {
  seq += 1;
  return `cca00000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

async function buildScenario(name: string): Promise<Scenario> {
  const session = nextId();
  const conv = nextId();
  const msg = nextId();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, ORG, `cap-${name}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false)`,
    [conv, ORG, CONTACT, session],
  );
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                           type, direction, status, body, sent_via, sent_at)
     values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', 'oi', 'external_device', now())`,
    [msg, ORG, conv, session, CONTACT],
  );
  return { session, conv, msg };
}

async function createAgent(
  sessionId: string,
  opts: { publicado: boolean; nome: string },
): Promise<string> {
  const agent = nextId();
  const version = nextId();
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, ORG, `Agente Portão ${opts.nome}`],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, $5, now())`,
    [version, ORG, agent, sessionId, opts.publicado ? "published" : "superseded"],
  );
  if (opts.publicado) {
    await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  }
  return agent;
}

async function createRouter(
  sessionId: string,
  opts: { fallback?: string | null; membro?: string | null },
): Promise<string> {
  const router = nextId();
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, is_active, fallback_agent_id)
     values ($1, $2, 'Roteador Portão', $3, true, $4)`,
    [router, ORG, sessionId, opts.fallback ?? null],
  );
  if (opts.membro) {
    await pool.query(
      `insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description)
       values ($1, $2, $3, 'suporte', 'dúvidas de suporte')`,
      [ORG, router, opts.membro],
    );
  }
  return router;
}


async function drenaEGeneratesJob(c: Scenario): Promise<boolean> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status)
     values ($1::uuid, 'ai_agent.dispatch_requested', 'message', $2::uuid,
             jsonb_build_object('organization_id', $1::text, 'conversation_id', $3::text,
                                'contact_id', $4::text, 'channel_session_id', $5::text,
                                'inbound_message_id', $2::text),
             'pending')
     returning id`,
    [ORG, c.msg, c.conv, CONTACT, c.session],
  );
  const eventId = rows[0]!.id;

  await drainTick(pool, DRAIN_KNOBS, log);

  const { rows: jobs } = await pool.query<{ n: number }>(
    "select count(*)::int as n from job_queue where source_event_id = $1",
    [eventId],
  );
  return jobs[0]!.n > 0;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'portao-capacidade', 'Portao Capacidade', 'Portao Capacidade')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead Portão', '+5511900000099') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("drain capacity gate — measures who EXECUTES", () => {
  it("agent published for the session: the turn is queued", async () => {
    const c = await buildScenario("publicado");
    await createAgent(c.session, { publicado: true, nome: "publicado" });

    expect(await drenaEGeneratesJob(c)).toBe(true);
  });

  it("agent PAUSED and without router: nothing is queued — pausing must stop spending", async () => {
    const c = await buildScenario("pausado");
    await createAgent(c.session, { publicado: false, nome: "pausado" });

    expect(await drenaEGeneratesJob(c)).toBe(false);
  });

  it("active router whose MEMBER is paused: nothing is queued", async () => {


    const c = await buildScenario("membro-pausado");
    const member = await createAgent(c.session, { publicado: false, nome: "membro-pausado" });
    await createRouter(c.session, { membro: member });

    expect(await drenaEGeneratesJob(c)).toBe(false);
  });

  it("active router with MEMBER published: the turn is queued", async () => {
    const c = await buildScenario("membro-publicado");
    const member = await createAgent(c.session, { publicado: true, nome: "membro-publicado" });
    await createRouter(c.session, { membro: member });

    expect(await drenaEGeneratesJob(c)).toBe(true);
  });

  it("active router whose FALLBACK is paused: nothing is queued", async () => {
    const c = await buildScenario("fallback-pausado");
    const fallback = await createAgent(c.session, { publicado: false, nome: "fallback-pausado" });
    await createRouter(c.session, { fallback });

    expect(await drenaEGeneratesJob(c)).toBe(false);
  });

  it("active router with FALLBACK published: the turn is queued", async () => {
    const c = await buildScenario("fallback-publicado");
    const fallback = await createAgent(c.session, { publicado: true, nome: "fallback-publicado" });
    await createRouter(c.session, { fallback });

    expect(await drenaEGeneratesJob(c)).toBe(true);
  });

  it("ARCHIVED agent with a published version: nothing is queued", async () => {
    const c = await buildScenario("arquivado");
    const agentLocal = await createAgent(c.session, { publicado: true, nome: "arquivado" });
    await pool.query(`update ai_agents set archived_at = now() where id = $1`, [agentLocal]);

    expect(await drenaEGeneratesJob(c)).toBe(false);
  });
});
