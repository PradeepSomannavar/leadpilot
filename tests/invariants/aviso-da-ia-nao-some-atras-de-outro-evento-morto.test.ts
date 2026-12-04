import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { drainTick } from "@/lib/agent-engine/edge/crm/drain";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { avisoDeEventoMorto, IA_QUE_NAO_RESPONDEU, TITULO_GENERICO } from "@/lib/event-log/aviso-de-evento-morto";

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

const ORG = "ed1a0000-0000-4000-8000-00000000000a";

const CONTACTFANTASMA = "ed1f0000-0000-4000-8000-0000000000ff";

const THOUSAND = 1000;

let seq = 0;
function nextId(): string {
  seq += 1;
  return `ed100000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

interface Scenario {
  session: string;
  conv: string;
}


async function buildOrganization(): Promise<Scenario> {
  const contact = nextId();
  const session = nextId();
  const conv = nextId();
  const agent = nextId();
  const version = nextId();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, 'ia-atras', 'IA atrás', 'IA atrás')`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Cliente', '+5511900001234')`,
    [contact, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'ia-atras', 'WORKING', '\\x00'::bytea)`,
    [session, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false)`,
    [conv, ORG, contact, session],
  );
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, 'Agente', 'você é um atendente', 'mcp_agent')`,
    [agent, ORG],
  );
  await pool.query(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                    provider, model, channel_session_id, status, published_at)
     values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now())`,
    [version, ORG, agent, session],
  );
  await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  return { session, conv };
}

async function noticeOfAverageOpen(): Promise<void> {
  const { title, body } = avisoDeEventoMorto({
    eventType: "media.derive_requested",
    tentativas: 5,
    motivo: "The model `claude-sonnet-5` does not exist or you do not have access to it",
  });
  await pool.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body)
     values ($1, 'event_dead', 'critical', $2, $3)`,
    [ORG, title, body],
  );
}


async function despachosMoribundos(c: Scenario, howMany: number): Promise<void> {
  await pool.query(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status, attempts)
     select $1::uuid, 'ai_agent.dispatch_requested', 'message', gen_random_uuid(),
            jsonb_build_object('conversation_id', $2::text, 'contact_id', $3::text,
                               'channel_session_id', $4::text, 'inbound_message_id', gen_random_uuid()::text),
            'pending', 4
       from generate_series(1, $5::int)`,
    [ORG, c.conv, CONTACTFANTASMA, c.session, howMany],
  );
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(sql, params);
  return rows[0]!.n;
}

const abertosWithTitulo = (titleLocal: string) =>
  count(
    `select count(*)::int as n from agent_inbox_items
      where organization_id = $1 and kind = 'event_dead' and status = 'open' and title = $2`,
    [ORG, titleLocal],
  );
const eventDeadTotals = () =>
  count(`select count(*)::int as n from agent_inbox_items where organization_id = $1 and kind = 'event_dead'`, [
    ORG,
  ]);
const mortos = () =>
  count(
    `select count(*)::int as n from event_log
      where organization_id = $1 and event_type = 'ai_agent.dispatch_requested' and status = 'dead'`,
    [ORG],
  );

const TITULO_AVERAGE = TITULO_GENERICO;
const KNOBS = { batchSize: THOUSAND, intervalMs: 0, idleIntervalMs: 0, debounceMs: 0, reapTimeoutMs: 300_000 };

let scenario: Scenario;

beforeAll(async () => {
  scenario = await buildOrganization();
});

afterAll(async () => {
  await pool.end();
});

describe("dispatch of the AI that dies with another event_dead already open in the organization", () => {
  it("with the media notice open, three dead dispatches open The AI notice", async () => {
    await noticeOfAverageOpen();
    expect(await abertosWithTitulo(TITULO_AVERAGE), "o controle: o aviso de mídia precisa estar aberto").toBe(1);

    await despachosMoribundos(scenario, 3);
    await drainTick(pool, KNOBS, log);

    expect(await mortos(), "o controle: os três despachos precisam ter morrido de fato").toBe(3);
    expect(
      await abertosWithTitulo(IA_QUE_NAO_RESPONDEU.titulo),
      "o aviso da IA sumiu atrás do de mídia (0) ou repetiu por despacho (3)",
    ).toBe(1);
    expect(await abertosWithTitulo(TITULO_AVERAGE), "o aviso de mídia não pode ser tocado").toBe(1);
  }, 60_000);

  it(`${THOUSAND} additional dead dispatches continue to be AN AI warning`, async () => {
    await despachosMoribundos(scenario, THOUSAND);
    await drainTick(pool, KNOBS, log);

    expect(await mortos(), "o controle: os mil despachos precisam ter morrido de fato").toBe(THOUSAND + 3);
    expect(await abertosWithTitulo(IA_QUE_NAO_RESPONDEU.titulo), "a Central foi inundada").toBe(1);
    expect(await eventDeadTotals(), "nasceu aviso além do de mídia e do da IA").toBe(2);
  }, 300_000);
});
