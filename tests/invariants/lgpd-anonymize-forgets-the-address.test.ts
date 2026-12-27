import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "e9de9041-0000-4000-8000-000000000001";
const REQ = "e9de9041-0000-4000-8000-000000000002";
const CONTACT = "e9de9041-0000-4000-8000-0000000000c1";
const CONTROL = "e9de9041-0000-4000-8000-0000000000c2";

const ADDRESS = {
  zip_code: "80000-000",
  street: "Rua XV de Novembro",
  number: "120",
  complement: "apto 42",
  district: "Centro",
  city: "Curitiba",
  state: "PR",
} as const;
const COLUMNS = Object.keys(ADDRESS) as (keyof typeof ADDRESS)[];

async function addressOf(id: string): Promise<Record<string, string | null>> {
  const { rows } = await pool.query<Record<string, string | null>>(
    `select ${COLUMNS.join(", ")} from contacts where id = $1 and organization_id = $2`,
    [id, ORG],
  );
  const row = rows[0];
  if (!row) throw new Error(`contato ${id} sumiu`);
  return row;
}

const NULO = Object.fromEntries(COLUMNS.map((c) => [c, null]));

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'endereco-lgpd-prova', 'Org de Prova', 'Org de Prova') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
     values ($1, $2, 'redact', 'manual', 'contact', now() + interval '15 days')
     on conflict (id) do nothing`,
    [REQ, ORG],
  );
  for (const [id, tel] of [
    [CONTACT, "+5541984490041"],
    [CONTROL, "+5541984490042"],
  ] as const) {
    await pool.query(
      `insert into contacts (id, organization_id, phone_number, ${COLUMNS.join(", ")})
       values ($1, $2, $3, ${COLUMNS.map((_, i) => `$${i + 4}`).join(", ")})`,
      [id, ORG, tel, ...COLUMNS.map((c) => ADDRESS[c])],
    );
  }
});

afterAll(async () => {
  await pool.query(`delete from contacts where organization_id = $1`, [ORG]);
  await pool.query(`delete from lgpd_requests where organization_id = $1`, [ORG]);
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("LGPD: the individual’s address appears together", () => {
  it("anonymization by the RPC resets the 7 columns; the neighboring contact stays", async () => {
    expect(await addressOf(CONTACT)).toEqual(ADDRESS);

    await pool.query(`select fn_lgpd_cascade_redact_contact($1, $2, $3)`, [ORG, CONTACT, REQ]);

    expect(await addressOf(CONTACT)).toEqual(NULO);
    expect(await addressOf(CONTROL)).toEqual(ADDRESS);
  });

  it("subsequent writing to an already anonymized contact does not record the address back", async () => {
    await pool.query(`update contacts set street = 'Rua XV de Novembro', zip_code = '80000-000' where id = $1`, [
      CONTACT,
    ]);
    expect(await addressOf(CONTACT)).toEqual(NULO);
  });
});
