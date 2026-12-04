import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { haQuemAtendaASessao } from "@/lib/ai/agents/quem-atende-a-sessao";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "cca10426-0000-4000-8000-000000000001";

let seq = 0;
function nextId(): string {
  seq += 1;
  return `cca10426-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

async function createSession(name: string): Promise<string> {
  const session = nextId();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, ORG, `jev-pausa-${name}`],
  );
  return session;
}


async function createAgent(sessionId: string, name: string, paused: boolean): Promise<string> {
  const agent = nextId();
  const version = nextId();
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, ORG, `Agente Pausa ${name}`],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now())`,
    [version, ORG, agent, sessionId],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  if (paused) {

    await pool.query(`update ai_agents set paused_at = now(), updated_at = now() where id = $1 and organization_id = $2`, [
      agent,
      ORG,
    ]);
  }
  return agent;
}

async function createRouter(sessionId: string, opts: { fallback?: string; membros?: string[] }): Promise<void> {
  const router = nextId();
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, is_active, fallback_agent_id)
     values ($1, $2, 'Roteador Pausa', $3, true, $4)`,
    [router, ORG, sessionId, opts.fallback ?? null],
  );
  for (const [i, member] of (opts.membros ?? []).entries()) {
    await pool.query(
      `insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description)
       values ($1, $2, $3, $4, 'dúvidas')`,
      [ORG, router, member, `intencao-${i}`],
    );
  }
}


async function respond(sessionId: string): Promise<{ doJev: boolean | null; doDreno: boolean | null }> {
  return {
    doJev: await haQuemAtendaASessao(pool, ORG, sessionId, { ignorarPausados: true }),
    doDreno: await haQuemAtendaASessao(pool, ORG, sessionId),
  };
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'jev-quem-nao-esta-pausado', 'Jev Pausa', 'Jev Pausa')
     on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("Is there anyone who answers UNPAUSED? — the gate that Jev's worker asks for", () => {
  it("the agent in the number paused on the screen: the version remains published, and Jev is not asked", async () => {
    const s = await createSession("agente");
    const agentLocal = await createAgent(s, "agente", true);
    const { rows } = await pool.query<{ publicado: boolean; pausado: boolean }>(
      `select v.status = 'published' as publicado, a.paused_at is not null as pausado
         from ai_agents a join ai_agent_versions v on v.id = a.published_version_id where a.id = $1`,
      [agentLocal],
    );
    expect(rows[0], "a pausa da tela mantém a publicação (a premissa deste arquivo)").toEqual({ publicado: true, pausado: true });

    expect(await respond(s)).toEqual({ doJev: false, doDreno: true });
  });

  it("control: same agent, no pause — Jev is asked", async () => {
    const s = await createSession("controle");
    await createAgent(s, "controle", false);
    expect(await respond(s)).toEqual({ doJev: true, doDreno: true });
  });

  it("the only member of the number router, paused by the screen: Jev is not asked", async () => {
    const longe = await createSession("membro-longe");
    const member = await createAgent(longe, "membro", true);
    const s = await createSession("membro");
    await createRouter(s, { membros: [member] });
    expect(await respond(s)).toEqual({ doJev: false, doDreno: true });
  });

  it("number router fallback, screen paused and no members: Jev is not asked", async () => {
    const longe = await createSession("fallback-longe");
    const fallback = await createAgent(longe, "fallback", true);
    const s = await createSession("fallback");
    await createRouter(s, { fallback });
    expect(await respond(s)).toEqual({ doJev: false, doDreno: true });
  });

  it("one member paused and another in the air: are there people who answer — Jev is asked", async () => {
    const longe = await createSession("misto-longe");
    const paused = await createAgent(longe, "misto-pausado", true);
    const inOnline = await createAgent(longe, "misto-no-ar", false);
    const s = await createSession("misto");
    await createRouter(s, { membros: [paused, inOnline] });
    expect(await respond(s)).toEqual({ doJev: true, doDreno: true });
  });
});
