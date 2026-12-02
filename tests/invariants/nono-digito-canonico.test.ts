import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "c0169000-0000-4000-8000-000000000001";

async function upsert(phone: string | null, lid: string | null, chatId: string): Promise<string> {
  const { rows } = await pool.query<{ fn_upsert_wa_contact: string }>(
    "select public.fn_upsert_wa_contact($1, $2, $3, $4, $5, $6)",
    [ORG, lid ? "lid" : "phone", phone, lid, chatId, null],
  );
  return rows[0]!.fn_upsert_wa_contact;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-nono-digito', 'Nono LTDA', 'Nono') on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("fn_upsert_wa_contact — ninth canonical digit", () => {
  it("records 12-digit cell number WITH 9", async () => {
    const id = await upsert("+553284793301", null, "553284793301@c.us");
    const { rows } = await pool.query<{ phone_number: string }>(
      "select phone_number from contacts where id = $1",
      [id],
    );
    expect(rows[0]!.phone_number).toBe("+5532984793301");
  });

  it("finds the 13-digit registration number again when WhatsApp sends it without the 9", async () => {
    const first = await upsert("+5531998966398", null, "5531998966398@c.us");
    const second = await upsert("+553198966398", null, "553198966398@c.us");
    expect(second).toBe(first);
    const { rows } = await pool.query<{ n: string }>(
      "select count(*)::text as n from contacts where organization_id = $1 and is_merged_into is null and phone_number in ('+553198966398','+5531998966398')",
      [ORG],
    );
    expect(rows[0]!.n).toBe("1");
  });

  it("fixed does NOT win 9", async () => {
    const id = await upsert("+553132345678", null, "553132345678@c.us");
    const { rows } = await pool.query<{ phone_number: string }>(
      "select phone_number from contacts where id = $1",
      [id],
    );
    expect(rows[0]!.phone_number).toBe("+553132345678");
  });
});
