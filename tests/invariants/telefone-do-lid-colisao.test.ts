import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "c0115a00-0000-4000-8000-000000000001";

async function upsert(kind: "phone" | "lid", phone: string | null, lid: string | null, chatId: string, notify: string | null): Promise<string> {
  const { rows } = await pool.query<{ fn_upsert_wa_contact: string }>(
    "select public.fn_upsert_wa_contact($1, $2, $3, $4, $5, $6)",
    [ORG, kind, phone, lid, chatId, notify],
  );
  return rows[0]!.fn_upsert_wa_contact;
}

async function createByPhone(name: string, phoneLocal: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, phone_number, source)
     values ($1, $2, $3, 'manual') returning id`,
    [ORG, name, phoneLocal],
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-colisao-lid', 'Colisao LTDA', 'Colisao') on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("positive control — the instrument is alive", () => {
  it("UNPRECEDENTED telephone contact @lid which already existed", async () => {


    const lid = "60100000000001";
    const first = await upsert("lid", null, lid, `${lid}@lid`, "Inedito Silva");
    const second = await upsert("lid", "+5531900010001", lid, `${lid}@lid`, null);
    expect(second, "tem de ser o MESMO contato").toBe(first);
    const { rows } = await pool.query<{ phone_number: string | null; wa_identity: string | null }>(
      "select phone_number, wa_identity from contacts where id = $1",
      [first],
    );
    expect(rows[0]!.phone_number).toBe("+5531900010001");
    expect(rows[0]!.wa_identity).toBe("phone:+5531900010001");
  });

  it("UNPRECEDENTED lid whose telephone number already exists merges into the telephone contact", async () => {
    const existing = await createByPhone("Veio do Pedido", "+5531900010002");
    const ofWhats = await upsert("lid", "+5531900010002", "60100000000002", "60100000000002@lid", "Zap do Pedido");
    expect(ofWhats).toBe(existing);
  });
});

describe("the discovered phone belongs to ANOTHER contact", () => {
  it("RPC returns an id instead of overflowing", async () => {
    const lid = "60100000000003";
    const ofLid = await upsert("lid", null, lid, `${lid}@lid`, "Privacidade Souza");
    const ofImport = await createByPhone("Souza da Planilha", "+5531900010003");
    expect(ofLid, "precondição: são dois contatos distintos").not.toBe(ofImport);

    await expect(
      upsert("lid", "+5531900010003", lid, `${lid}@lid`, "Privacidade Souza"),
      "descobrir o telefone não pode derrubar a ingestão da mensagem",
    ).resolves.toBeTruthy();
  });

  it("Due to the path that ingest uses, the error becomes a LOST message and not a visible error", async () => {
    const lid = "60100000000004";
    await upsert("lid", null, lid, `${lid}@lid`, "Perdida Lima");
    await createByPhone("Lima da Planilha", "+5531900010004");

    const admin = pgComoSupabase(pool);
    const { data: date, error } = await admin.rpc("fn_upsert_wa_contact" as never, {
      p_org: ORG,
      p_kind: "lid",
      p_phone: "+5531900010004",
      p_lid: lid,
      p_chat_id: `${lid}@lid`,
      p_notify: "Perdida Lima",
    } as never);

    expect(error, `a RPC devolveu erro — o ingest descartaria a mensagem: ${error?.message ?? ""}`).toBeNull();
    expect(date, "sem contact_id o ingest faz `return` e a mensagem some").toBeTruthy();
  });
});
