import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { GOV_MANAGER, GOV_ORG, seedGov } from "./gov-helpers";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "e3315000-0000-4000-8000-000000000001";

const NUMBER_OF_RECORD_EMPTY = "+5541991234567";

const GRAFIA_SHORT = "+554198765432";
const NUMBER_PROMOVIDO = "+5541998765432";
const NUMBER_OF_PERDEDOR = "+5541977776666";

const LID_EMPTY = "3315001";
const ID_EMPTY = "e3315000-0000-4000-8000-000000000101";
const ID_PROMOTION = "e3315000-0000-4000-8000-000000000102";

const ID_VENCEDOR_EMPTY = "e3315000-0000-4000-8000-000000000104";
const ID_PERDEDOR = "e3315000-0000-4000-8000-000000000106";

async function contact(
  id: string,
  fields: { telefone?: string | null; lid?: string | null; org?: string } = {},
): Promise<string> {
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number, source_metadata, is_anonymized)
     values ($1, $2, $3, $4, $5, false)`,
    [
      id,
      fields.org ?? ORG,
      "Ficha 3315",
      fields.telefone ?? null,
      fields.lid ? JSON.stringify({ waha_lid: fields.lid }) : "{}",
    ],
  );
  return id;
}


async function phoneOf(id: string): Promise<string | null> {
  const { rows } = await pool.query<{ phone_number: string | null }>(
    "select phone_number from contacts where id = $1",
    [id],
  );
  return rows[0]?.phone_number ?? null;
}


async function eventsOf(
  id: string,
  org: string = ORG,
): Promise<Array<{ entity_kind: string; entity_id: string; organization_id: string; payload: Record<string, unknown>; metadata: Record<string, unknown> }>> {
  const { rows } = await pool.query(
    `select entity_kind, entity_id, organization_id, payload, metadata
       from event_log
      where organization_id = $1 and entity_id = $2 and event_type = 'contact.phone_added'
      order by created_at`,
    [org, id],
  );
  return rows;
}

async function upsertWaContact(
  kind: string,
  phone: string | null,
  lid: string | null,
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    "select public.fn_upsert_wa_contact($1, $2, $3, $4, $5, $6) as id",
    [ORG, kind, phone, lid, "chat-3315", "Ficha 3315"],
  );
  return rows[0]!.id;
}


async function mergeHowManager(main: string, secundarios: string[]) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: GOV_MANAGER, role: "authenticated", aal: "aal1" }),
    ]);
    const { rows } = await c.query<{ r: Record<string, unknown> }>(
      "select public.fn_mesclar_contatos($1, $2, $3) as r",
      [GOV_ORG, main, secundarios],
    );
    await c.query("commit");
    return rows[0]!.r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  seedGov();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-3315-telefone', 'Telefone LTDA', 'Telefone')
     on conflict (id) do nothing`,
    [ORG],
  );
  await contact(ID_EMPTY, { lid: LID_EMPTY });
  await contact(ID_PROMOTION, { telefone: GRAFIA_SHORT });
  await contact(ID_VENCEDOR_EMPTY, { org: GOV_ORG });
  await contact(ID_PERDEDOR, { telefone: NUMBER_OF_PERDEDOR, org: GOV_ORG });
});

afterAll(async () => {
  await pool.end();
});

describe("#3315 — `fn_upsert_wa_contact` issues on transition", () => {
  it("the numberless form that receives one is issued ONCE, with the canonical contact and number", async () => {
    const id = await upsertWaContact("lid", NUMBER_OF_RECORD_EMPTY, LID_EMPTY);
    expect(id).toBe(ID_EMPTY);

    expect(await phoneOf(ID_EMPTY)).toBe(NUMBER_OF_RECORD_EMPTY);

    const events = await eventsOf(ID_EMPTY);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      entity_kind: "contact",
      entity_id: ID_EMPTY,
      organization_id: ORG,
      payload: { phone_number: NUMBER_OF_RECORD_EMPTY },
    });
  });

  it("the SECOND call with the same number DOES NOT go through — the plug was no longer empty", async () => {
    await upsertWaContact("lid", NUMBER_OF_RECORD_EMPTY, LID_EMPTY);
    expect(await eventsOf(ID_EMPTY)).toHaveLength(1);
  });

  it("CONTROL: without a number in the payload there is no gain or event", async () => {
    const id = await upsertWaContact("lid", null, LID_EMPTY);
    expect(id).toBe(ID_EMPTY);
    expect(await eventsOf(ID_EMPTY)).toHaveLength(1);
  });

  it("spelling PROMOTION (12→13 of the SAME number) is NOT telephone gain", async () => {
    const id = await upsertWaContact("phone", GRAFIA_SHORT, null);
    expect(id).toBe(ID_PROMOTION);


    expect(await phoneOf(ID_PROMOTION)).toBe(NUMBER_PROMOVIDO);
    expect(await eventsOf(ID_PROMOTION)).toHaveLength(0);
  });

  it("NEW contact does not issue — no one got a phone, he was born with one", async () => {
    const id = await upsertWaContact("phone", "+5541955554444", null);

    expect(id).not.toBe(ID_EMPTY);
    expect(id).not.toBe(ID_PROMOTION);
    expect(await phoneOf(id)).toBe("+5541955554444");
    expect(await eventsOf(id)).toHaveLength(0);
  });
});

describe("#3315 — `fn_mesclar_contatos` DOES NOT emit", () => {
  it("join under session manager succeeds and does not issue — empty winner inherits number silently", async () => {
    await expect(mergeHowManager(ID_VENCEDOR_EMPTY, [ID_PERDEDOR])).resolves.toBeTruthy();
    expect(await phoneOf(ID_VENCEDOR_EMPTY)).toBe(NUMBER_OF_PERDEDOR);
    expect(await eventsOf(ID_VENCEDOR_EMPTY, GOV_ORG)).toHaveLength(0);
  });
});
