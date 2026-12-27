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

const ORG = "ed0a0000-0000-4000-8000-00000000000a";
const ORG_B = "ed0b0000-0000-4000-8000-00000000000b";

const CONTACTFANTASMA = "ed0f0000-0000-4000-8000-0000000000ff";

const THOUSAND = 1000;

let seq = 0;
function nextId(): string {
  seq += 1;
  return `ed000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

interface Scenario {
  org: string;
  session: string;
  conv: string;
}


async function buildOrganization(org: string, slug: string): Promise<Scenario> {
  const contact = nextId();
  const session = nextId();
  const conv = nextId();
  const agent = nextId();
  const version = nextId();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4)`,
    [org, slug, slug, slug],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Cliente', $3)`,
    [contact, org, `+55119${String(seq).padStart(8, "0")}`],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, org, `morto-${slug}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false)`,
    [conv, org, contact, session],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, 'Agente', 'você é um atendente', 'mcp_agent')`,
    [agent, org],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now())`,
    [version, org, agent, session],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  return { org, session, conv };
}

async function despachosMoribundos(c: Scenario, howMany: number): Promise<void> {
  await pool.query(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status, attempts)
     select $1::uuid, 'ai_agent.dispatch_requested', 'message', gen_random_uuid(),
            jsonb_build_object('conversation_id', $2::text, 'contact_id', $3::text,
                               'channel_session_id', $4::text, 'inbound_message_id', gen_random_uuid()::text),
            'pending', 4
       from generate_series(1, $5::int)`,
    [c.org, c.conv, CONTACTFANTASMA, c.session, howMany],
  );
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(sql, params);
  return rows[0]!.n;
}

const noticesAbertos = (org: string) =>
  count(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1 and kind = 'event_dead' and status = 'open'`,
    [org],
  );
const noticesTotals = (org: string) =>
  count(
    `select count(*)::int as n from agent_inbox_items where organization_id = $1 and kind = 'event_dead'`,
    [org],
  );
const mortos = (org: string) =>
  count(
    `select count(*)::int as n from event_log
      where organization_id = $1 and event_type = 'ai_agent.dispatch_requested' and status = 'dead'`,
    [org],
  );

const KNOBS = { batchSize: THOUSAND, intervalMs: 0, idleIntervalMs: 0, debounceMs: 0, reapTimeoutMs: 300_000 };

let a: Scenario;
let b: Scenario;

beforeAll(async () => {
  a = await buildOrganization(ORG, "morto-a");
  b = await buildOrganization(ORG_B, "morto-b");
});

afterAll(async () => {
  await pool.end();
});

describe("dispatch of AI that dies — Central receives ONE notice per organization", () => {
  it(`${THOUSAND} dead dispatches on the same tick open ONE warning`, async () => {
    await despachosMoribundos(a, THOUSAND);

    await drainTick(pool, KNOBS, log);

    expect(await mortos(ORG), "o controle: os mil despachos precisam ter morrido de fato").toBe(THOUSAND);
    expect(await noticesAbertos(ORG), "a Central foi inundada — ou ficou muda").toBe(1);
  }, 300_000);

  it("an organization's open notice does not silence its NEIGHBOR", async () => {
    expect(await noticesAbertos(ORG)).toBe(1);
    await despachosMoribundos(b, 1);

    await drainTick(pool, KNOBS, log);

    expect(await mortos(ORG_B)).toBe(1);
    expect(await noticesAbertos(ORG_B), "o dedupe vazou entre organizações").toBe(1);
  }, 60_000);

  it("resolved the warning, the next death opens ANOTHER", async () => {
    await pool.query(
      `update agent_inbox_items set status = 'resolved' where organization_id = $1 and kind = 'event_dead'`,
      [ORG],
    );
    await despachosMoribundos(a, 1);

    await drainTick(pool, KNOBS, log);

    expect(await mortos(ORG)).toBe(THOUSAND + 1);
    expect(await noticesTotals(ORG), "resolver o aviso deixou a organização cega para a próxima pane").toBe(2);
    expect(await noticesAbertos(ORG)).toBe(1);
  }, 60_000);
});
