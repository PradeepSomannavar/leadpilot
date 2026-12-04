import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  escalateCase,
  markAwaitingLead,
  openCase,
  provideCaseUpdate,
} from "@/lib/agent-engine/agent/human-cases";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "cdcdcdcd-0000-4000-8000-000000000001";
const SESSION = "cdcdcdcd-0000-4000-8000-000000000002";
const ACTOR = "cdcdcdcd-0000-4000-8000-000000000003";
const CONTACTDOTURNO = "cdcdcdcd-0000-4000-8000-000000000011";
const CONVERSATIONDOTURNO = "cdcdcdcd-0000-4000-8000-000000000012";
const CONTACTDEB = "cdcdcdcd-0000-4000-8000-000000000021";
const CONVERSATIONDEB = "cdcdcdcd-0000-4000-8000-000000000022";

async function conversation(id: string, contact: string, suffix: string) {
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Contato de Prova', $3) on conflict (id) do nothing`,
    [contact, ORG, `+5511700${suffix}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'ai_handling', false) on conflict (id) do nothing`,
    [id, ORG, contact, SESSION],
  );
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'caso-turno-prova', 'Org de Prova', 'Org de Prova') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'caso-turno-prova', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into auth.users (id, email) values ($1, 'caso-turno@prova.test') on conflict (id) do nothing`,
    [ACTOR],
  );
  await conversation(CONVERSATIONDOTURNO, CONTACTDOTURNO, "000011");
  await conversation(CONVERSATIONDEB, CONTACTDEB, "000021");
});

afterAll(async () => {
  await pool.end();
});

describe("provideCaseUpdate — scope of shift conversation", () => {
  it("case of another conversation remains intact; that of the conversation itself passes", async () => {
    const open = await openCase(pool, { tenantId: ORG, conversationId: CONVERSATIONDEB }, {
      title: "Precisa do endereço",
      summary: "Falta o endereço de entrega.",
      blocker: "Sem endereço não despacha.",
    });
    if (!open.ok) throw new Error("setup falhou");
    await markAwaitingLead(pool, ORG, open.caseId, ACTOR, "Qual o endereço?");

    const alheio = await provideCaseUpdate(pool, { tenantId: ORG, conversationId: CONVERSATIONDOTURNO }, {
      caseId: open.caseId,
      info: "texto de outro cliente",
    });
    expect(alheio).toMatchObject({ ok: false, error: { code: "invalid_case_state" } });

    const status = await pool.query(`select status from agent_cases where id = $1`, [open.caseId]);
    expect(status.rows[0]).toMatchObject({ status: "awaiting_lead" });
    const events = await pool.query(
      `select 1 from agent_case_events where case_id = $1 and kind = 'lead_provided'`,
      [open.caseId],
    );
    expect(events.rows).toHaveLength(0);


    const own = await provideCaseUpdate(pool, { tenantId: ORG, conversationId: CONVERSATIONDEB }, {
      caseId: open.caseId,
      info: "Rua das Flores, 10",
    });
    expect(own).toMatchObject({ ok: true });

    await escalateCase(pool, ORG, open.caseId, ACTOR, "limpeza do teste");
  });
});
