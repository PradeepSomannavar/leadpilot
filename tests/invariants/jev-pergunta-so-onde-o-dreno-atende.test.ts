import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { drainTick } from "@/lib/agent-engine/edge/crm/drain";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { haQuemAtendaASessao, palavrasDeQuemPodeAtender } from "@/lib/ai/agents/quem-atende-a-sessao";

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

const ORG = "cca00426-0000-4000-8000-000000000001";
const CONTACT = "cca00426-0000-4000-8000-000000000002";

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
  return `cca00426-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

async function buildScenario(name: string): Promise<Scenario> {
  const session = nextId();
  const conv = nextId();
  const msg = nextId();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, ORG, `jev-cap-${name}`],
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
  opts: { publicado: boolean; nome: string; palavras?: string[] },
): Promise<string> {
  const agent = nextId();
  const version = nextId();
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, ORG, `Agente Portão ${opts.nome}`],
  );


  const words = opts.palavras === undefined ? "" : ", handoff_keywords";
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at${words})
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, $5, now()${words ? ", $6" : ""})`,
    [version, ORG, agent, sessionId, opts.publicado ? "published" : "superseded", ...(opts.palavras ? [opts.palavras] : [])],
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

async function portao(c: Scenario): Promise<boolean> {
  const ofJev = await haQuemAtendaASessao(pool, ORG, c.session);
  const ofDreno = await drenaEGeneratesJob(c);
  expect(ofJev, "o worker do Jev e o dreno discordam sobre quem atende").toBe(ofDreno);
  return ofDreno;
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
     values ($1, 'jev-quem-atende', 'Jev Quem Atende', 'Jev Quem Atende')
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

describe("Jev's drain and worker respond the same: is there anyone who meets the number?", () => {
  it("agent published in the number: they both say yes", async () => {
    const c = await buildScenario("publicado");
    await createAgent(c.session, { publicado: true, nome: "publicado" });
    expect(await portao(c)).toBe(true);
  });

  it("PAUSED agent and no router: both say no", async () => {
    const c = await buildScenario("pausado");
    await createAgent(c.session, { publicado: false, nome: "pausado" });
    expect(await portao(c)).toBe(false);
  });

  it("ARCHIVED agent with published version: both say no", async () => {
    const c = await buildScenario("arquivado");
    const agentLocal = await createAgent(c.session, { publicado: true, nome: "arquivado" });
    await pool.query(`update ai_agents set archived_at = now() where id = $1`, [agentLocal]);
    expect(await portao(c)).toBe(false);
  });

  it("the company's sole agent, published in ANOTHER issue: they both say no here — and yes there", async () => {
    const other = await buildScenario("outro-numero-a");
    await createAgent(other.session, { publicado: true, nome: "outro-numero" });
    const c = await buildScenario("outro-numero-b");
    expect(await portao(c)).toBe(false);
    expect(await portao(other), "no número dele, atende (controle)").toBe(true);
  });

  it("active router with all members paused: both say no", async () => {
    const c = await buildScenario("membros-pausados");
    const member = await createAgent(c.session, { publicado: false, nome: "membro-pausado" });
    await createRouter(c.session, { membro: member });
    expect(await portao(c)).toBe(false);
  });

  it("active router only with the fallback published (in another issue): both say yes", async () => {
    const longe = await buildScenario("so-fallback-longe");
    const fallback = await createAgent(longe.session, { publicado: true, nome: "so-fallback" });
    const c = await buildScenario("so-fallback");
    await createRouter(c.session, { fallback });
    expect(await portao(c)).toBe(true);
  });
});

describe("words of passage from those who can attend the conversation", () => {
  const withWords = (sessionLocal: string, name: string, word: string, published = true): Promise<string> =>
    createAgent(sessionLocal, { publicado: published, nome: name, palavras: [word] });

  it("joins the number, the router (member and fallback) and the campaign; Leave out the paused, the outside and the inactive router", async () => {
    const c = await buildScenario("palavras");
    const outside = await buildScenario("palavras-fora");
    const longe = await buildScenario("palavras-longe");
    await withWords(c.session, "palavras-no-numero", "no-numero");
    await withWords(c.session, "palavras-pausado", "pausado", false);
    const member = await withWords(outside.session, "palavras-membro", "membro");
    const fallback = await withWords(outside.session, "palavras-fallback", "fallback");
    const ofCampaign = await withWords(longe.session, "palavras-campanha", "campanha");
    await withWords(outside.session, "palavras-de-fora", "de-fora");
    const ofInactive = await withWords(outside.session, "palavras-inativo", "roteador-inativo");


    const inactive = await createRouter(c.session, { membro: ofInactive });
    await pool.query(`update ai_routers set is_active = false where id = $1`, [inactive]);
    await createRouter(c.session, { membro: member, fallback });

    const campaign = nextId();
    await pool.query(
      `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, lia_ref, agent_id)
       values ($1, $2, 'Campanha das palavras', $3, 'legitimate_interest', 'LIA-PALAVRAS', $4)`,
      [campaign, ORG, outside.session, ofCampaign],
    );
    await pool.query(
      `insert into campaign_recipients (organization_id, campaign_id, contact_id, conversation_id, recipient_address, rendered_body)
       values ($1, $2, $3, $4, '+5511900000099', 'oi')`,
      [ORG, campaign, CONTACT, c.conv],
    );

    expect((await palavrasDeQuemPodeAtender(pool, ORG, c.session, c.conv)).sort()).toEqual([
      "campanha",
      "fallback",
      "membro",
      "no-numero",
    ]);


    expect((await palavrasDeQuemPodeAtender(pool, ORG, outside.session, outside.conv)).sort()).toEqual([
      "de-fora",
      "fallback",
      "membro",
      "roteador-inativo",
    ]);
  });
});
