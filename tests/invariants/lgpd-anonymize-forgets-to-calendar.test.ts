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

const ORG = "a9e0da00-0000-4000-8000-000000000001";
const REQ = "a9e0da00-0000-4000-8000-000000000002";
const CONTACT = "a9e0da00-0000-4000-8000-0000000000c1";
const CONTROL = "a9e0da00-0000-4000-8000-0000000000c2";

async function calendarOf(id: string): Promise<string | null> {
  const { rows } = await pool.query<{ address_book_name: string | null }>(
    `select address_book_name from contacts where id = $1 and organization_id = $2`,
    [id, ORG],
  );
  return rows[0]?.address_book_name ?? null;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'agenda-lgpd-prova', 'Org de Prova', 'Org de Prova') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
     values ($1, $2, 'redact', 'manual', 'contact', now() + interval '15 days')
     on conflict (id) do nothing`,
    [REQ, ORG],
  );
  for (const [id, tel] of [
    [CONTACT, "+5562984480025"],
    [CONTROL, "+5562984480026"],
  ] as const) {
    await pool.query(
      `insert into contacts (id, organization_id, phone_number, address_book_name)
       values ($1, $2, $3, 'Maria caloteira')`,
      [id, ORG, tel],
    );
  }
});

afterAll(async () => {
  await pool.query(`delete from contacts where organization_id = $1`, [ORG]);
  await pool.query(`delete from lgpd_requests where organization_id = $1`, [ORG]);
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("LGPD: the name of the agenda comes out together", () => {
  it("anonymization by RPC resets address_book_name; the neighboring contact stays", async () => {
    expect(await calendarOf(CONTACT)).toBe("Maria caloteira");

    await pool.query(`select fn_lgpd_cascade_redact_contact($1, $2, $3)`, [ORG, CONTACT, REQ]);

    expect(await calendarOf(CONTACT)).toBeNull();
    expect(await calendarOf(CONTROL)).toBe("Maria caloteira");
  });

  it("subsequent writing to an already anonymized contact does not record the name back", async () => {
    await pool.query(`update contacts set address_book_name = 'Maria caloteira' where id = $1`, [CONTACT]);
    expect(await calendarOf(CONTACT)).toBeNull();
  });
});
