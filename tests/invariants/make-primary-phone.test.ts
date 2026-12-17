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

const ORG = "9042a000-0000-4000-8000-000000000001";
const OTHER = "9042a000-0000-4000-8000-000000000002";

let seq = 0;
function uid(): string {
  seq += 1;
  return `9042c000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

async function record(org: string, phone: string, lid: string | null) {
  const id = uid();
  await pool.query(
    "insert into contacts (id, organization_id, phone_number, source_metadata) values ($1, $2, $3, $4)",
    [id, org, phone, lid ? { waha_lid: lid, waha_chat_id: `${lid}@lid` } : {}],
  );
  return id;
}

async function extra(org: string, contact: string, phone: string, lid: string | null) {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contact_phones (organization_id, contact_id, phone_number, wa_lid, whatsapp, tipo)
     values ($1, $2, $3, $4, 'sim', 'celular') returning id`,
    [org, contact, phone, lid],
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-9042-principal-a"],
    [OTHER, "org-9042-principal-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Principal LTDA', 'Principal') on conflict (id) do nothing`,
      [id, slug],
    );
  }
});

afterAll(async () => {
  await pool.query("delete from organizations where id in ($1, $2)", [ORG, OTHER]);
  await pool.end();
});

describe("fn_turn_home_phone", () => {
  it("exchange the two, each with its own type, WhatsApp and handle", async () => {
    const id = await record(ORG, "+551533330001", "90420010000001");
    const ext = await extra(ORG, id, "+5515999990002", "90420020000002");

    await pool.query("select public.fn_tornar_telefone_principal($1, $2, $3)", [ORG, id, ext]);

    const { rows: c } = await pool.query(
      `select phone_number, phone_type, phone_whatsapp, wa_lid, source_metadata->>'waha_chat_id' as chat
         from contacts where id = $1`,
      [id],
    );
    expect(c[0]).toEqual({
      phone_number: "+5515999990002",
      phone_type: "celular",
      phone_whatsapp: "sim",
      wa_lid: "90420020000002",
      chat: null,
    });
    const { rows: t } = await pool.query(
      "select phone_number, tipo, wa_lid, origem from contact_phones where organization_id = $1 and contact_id = $2",
      [ORG, id],
    );

    expect(t).toEqual([{ phone_number: "+551533330001", tipo: "fixo", wa_lid: "90420010000001", origem: "manual" }]);
  });

  it("the label carries the number, in both directions (#4242, item 2)", async () => {
    const id = await record(ORG, "+5511942420001", null);
    await pool.query("update contacts set phone_label = $2 where id = $1", [id, "Casa"]);
    const { rows: created } = await pool.query<{ id: string }>(
      `insert into contact_phones (organization_id, contact_id, phone_number, whatsapp, tipo, rotulo)
       values ($1, $2, $3, 'sim', 'celular', 'Trabalho') returning id`,
      [ORG, id, "+5511942420002"],
    );
    const ext = created[0]!.id;

    await pool.query("select public.fn_tornar_telefone_principal($1, $2, $3)", [ORG, id, ext]);



    const { rows: c } = await pool.query("select phone_label from contacts where id = $1", [id]);
    expect(c[0]!.phone_label).toBe("Trabalho");
    const { rows: t } = await pool.query(
      "select rotulo from contact_phones where organization_id = $1 and contact_id = $2",
      [ORG, id],
    );
    expect(t).toEqual([{ rotulo: "Casa" }]);
  });

  it("record without a phone does not keep a label: removal and anonymization take it with them (migration 9354)", async () => {


    const removed = await record(ORG, "+5511942420101", null);
    await pool.query("update contacts set phone_label = 'Casa da mãe' where id = $1", [removed]);
    await pool.query("update contacts set phone_number = null where id = $1", [removed]);

    const anonymized = await record(ORG, "+5511942420102", null);
    await pool.query("update contacts set phone_label = 'Casa da mãe' where id = $1", [anonymized]);
    await pool.query("select fn_lgpd_cascade_redact_contact($1, $2, null)", [ORG, anonymized]);

    const { rows } = await pool.query(
      "select phone_number, phone_label from contacts where id = any($1::uuid[]) order by phone_label nulls first",
      [[removed, anonymized]],
    );
    expect(rows).toEqual([
      { phone_number: null, phone_label: null },
      { phone_number: null, phone_label: null },
    ]);
  });

  it("extra from another organization is rejected and nothing changes", async () => {
    const id = await record(ORG, "+551533330101", null);
    const alheia = await record(OTHER, "+551533330102", null);
    const extAlheio = await extra(OTHER, alheia, "+5515999990103", null);


    await expect(
      pool.query("select public.fn_tornar_telefone_principal($1, $2, $3)", [ORG, id, extAlheio]),
    ).rejects.toMatchObject({ code: "P0002" });
    const { rows } = await pool.query("select phone_number from contacts where id = $1", [id]);
    expect(rows[0]!.phone_number).toBe("+551533330101");
  });

  it("anon does not perform", async () => {
    const { rows } = await pool.query<{ pode: boolean }>(
      "select has_function_privilege('anon', 'public.fn_tornar_telefone_principal(uuid, uuid, uuid)', 'execute') as pode",
    );
    expect(rows[0]!.pode).toBe(false);
  });
});
