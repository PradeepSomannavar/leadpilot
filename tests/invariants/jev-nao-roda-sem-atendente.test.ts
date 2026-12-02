import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

import { haQuemAtendaAOrganizacao, haQuemAtendaASessao } from "@/lib/ai/agents/quem-atende-a-sessao";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

let seq = 0;
function nextId(): string {
  seq += 1;
  return `cca30426-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

async function createOrganization(name: string): Promise<string> {
  const org = nextId();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $3)`,
    [org, `jev-nao-roda-${name}`, `Jev Não Roda ${name}`],
  );
  return org;
}

async function createSession(org: string, name: string): Promise<string> {
  const session = nextId();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, org, `jev-nao-roda-${name}`],
  );
  return session;
}


async function createAgent(
  org: string,
  sessionId: string,
  state: { pausado?: boolean; arquivado?: boolean } = {},
): Promise<string> {
  const agent = nextId();
  const version = nextId();
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, org, `Agente ${agent.slice(-4)}`],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now())`,
    [version, org, agent, sessionId],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  if (state.pausado) {

    await pool.query(`update ai_agents set paused_at = now(), updated_at = now() where id = $1 and organization_id = $2`, [agent, org]);
  }
  if (state.arquivado) {
    await pool.query(`update ai_agents set archived_at = now() where id = $1 and organization_id = $2`, [agent, org]);
  }
  return agent;
}

async function createRouter(org: string, sessionId: string, members: string[]): Promise<void> {
  const router = nextId();
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, is_active)
     values ($1, $2, 'Roteador Não Roda', $3, true)`,
    [router, org, sessionId],
  );
  for (const [i, member] of members.entries()) {
    await pool.query(
      `insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description)
       values ($1, $2, $3, $4, 'dúvidas')`,
      [org, router, member, `intencao-${i}`],
    );
  }
}


async function respond(org: string): Promise<{ doCartao: boolean | null; algumNumeroDoWorker: boolean }> {
  const { rows } = await pool.query<{ id: string }>(`select id from channel_sessions where organization_id = $1`, [org]);
  const byNumber = await Promise.all(rows.map((r) => haQuemAtendaASessao(pool, org, r.id, { ignorarPausados: true })));
  return { doCartao: await haQuemAtendaAOrganizacao(pool, org), algumNumeroDoWorker: byNumber.some((r) => r === true) };
}

afterAll(async () => {
  await pool.end();
});

describe("Is there anyone who answers, without pause, any number in the organization? — the 'Does not run' of order tasks", () => {
  it("no agent: does not run", async () => {
    const org = await createOrganization("vazia");
    await createSession(org, "vazia");
    expect(await respond(org)).toEqual({ doCartao: false, algumNumeroDoWorker: false });
  });

  it("the only agent, paused by the screen (the version is still published): does not run", async () => {
    const org = await createOrganization("pausada");
    const s = await createSession(org, "pausada");
    await createAgent(org, s, { pausado: true });
    expect(await respond(org)).toEqual({ doCartao: false, algumNumeroDoWorker: false });
  });

  it("the only agent, archived: does not run", async () => {
    const org = await createOrganization("arquivada");
    const s = await createSession(org, "arquivada");
    await createAgent(org, s, { arquivado: true });
    expect(await respond(org)).toEqual({ doCartao: false, algumNumeroDoWorker: false });
  });

  it("an agent on the air in one of the numbers: wheel", async () => {
    const org = await createOrganization("no-ar");
    await createSession(org, "no-ar-sem-ninguem");
    const s = await createSession(org, "no-ar");
    await createAgent(org, s);
    expect(await respond(org)).toEqual({ doCartao: true, algumNumeroDoWorker: true });
  });

  it("the active router in a number, with the only member paused: does not run — and the drain, without the option, would open (control)", async () => {
    const org = await createOrganization("roteador");
    const longe = await createSession(org, "roteador-longe");
    const paused = await createAgent(org, longe, { pausado: true });
    const s = await createSession(org, "roteador");
    await createRouter(org, s, [paused]);
    expect(await haQuemAtendaASessao(pool, org, s), "o portão do dreno não lê a pausa").toBe(true);
    expect(await respond(org)).toEqual({ doCartao: false, algumNumeroDoWorker: false });
  });

  it("OTHER organization's on-air agent does not count", async () => {
    const other = await createOrganization("outra");
    await createAgent(other, await createSession(other, "outra"));
    const org = await createOrganization("so-a-outra-tem");
    await createSession(org, "so-a-outra-tem");
    expect(await respond(other), "controle: a outra roda").toEqual({ doCartao: true, algumNumeroDoWorker: true });
    expect(await respond(org)).toEqual({ doCartao: false, algumNumeroDoWorker: false });
  });
});
