import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import * as fs from "node:fs";
import * as path from "node:path";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});


function backfillOfBaseline(): string {
  const sql = fs.readFileSync(path.join(process.cwd(), "supabase/baseline.sql"), "utf8");
  const target = /update public\.contacts\s+set display_name = null[\s\S]*?;/g;
  const achados = sql.match(target);
  if (!achados || achados.length !== 1) {
    throw new Error(
      `esperava EXATAMENTE 1 backfill de display_name no baseline, achei ${achados?.length ?? 0} — ` +
        "o teste perdeu o alvo e mediria o vazio",
    );
  }
  return achados[0]!;
}

const ORG = "11d7e100-0000-4000-8000-000000000001";

interface Contact {
  id: string;
  phone_number: string | null;
  display_name: string | null;
  wa_identity: string | null;
  wa_lid: string | null;
}

async function upsert(args: {
  kind: "phone" | "lid";
  phone?: string | null;
  lid?: string | null;
  chatId: string;
  notify?: string | null;
  phoneAlt?: string | null;
}): Promise<string> {
  const { rows } = await pool.query<{ fn_upsert_wa_contact: string }>(
    "select public.fn_upsert_wa_contact($1, $2, $3, $4, $5, $6)",
    [ORG, args.kind, args.phone ?? args.phoneAlt ?? null, args.lid ?? null, args.chatId, args.notify ?? null],
  );
  return rows[0]!.fn_upsert_wa_contact;
}

async function read(id: string): Promise<Contact> {
  const { rows } = await pool.query<Contact>(
    "select id, phone_number, display_name, wa_identity, wa_lid from contacts where id = $1",
    [id],
  );
  return rows[0]!;
}

async function howManyContacts(): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*) as n from contacts where organization_id = $1 and is_merged_into is null",
    [ORG],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-telefone-lid', 'Lid LTDA', 'Lid') on conflict (id) do nothing`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("wa_lid — the correlation that survives the phone", () => {
  it("is derived from metadata and normalizes the @lid suffix", async () => {
    const id = await upsert({ kind: "lid", lid: "100000000000001@lid", chatId: "100000000000001@lid", notify: "Com Sufixo" });
    const c = await read(id);


    expect(c.wa_lid).toBe("100000000000001");
  });

  it("contact without lid has NULL wa_lid, not empty string", async () => {


    const id = await upsert({ kind: "phone", phone: "+5531900000001", chatId: "5531900000001@c.us", notify: "Só Telefone" });
    const c = await read(id);
    expect(c.wa_lid).toBeNull();
    expect(c.wa_identity).toBe("phone:+5531900000001");
  });
});

describe("the reunion — the defect that duplicated contact", () => {
  it("the SAME @lid finds contact again after he gets a phone number", async () => {
    const lid = "100000000000005";
    const before = await howManyContacts();


    const first = await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, notify: "Reencontro Silva" });
    expect((await read(first)).phone_number).toBeNull();


    const second = await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, phoneAlt: "+5531988887777" });
    expect(second, "tem de ser o MESMO contato").toBe(first);
    expect((await read(first)).phone_number).toBe("+5531988887777");

    const third = await upsert({ kind: "lid", lid, chatId: `${lid}@lid` });
    expect(third, "o @lid tem de reencontrar o contato que já tem telefone").toBe(first);

    expect(await howManyContacts(), "três mensagens, UM contato").toBe(before + 1);
  });

  it("those who already existed via PHONE do not become a second contact when writing on WhatsApp", async () => {
    const before = await howManyContacts();
    const { rows } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, phone_number, source)
       values ($1, 'Veio da Planilha', '+5531977776666', 'manual') returning id`,
      [ORG],
    );
    const existing = rows[0]!.id;

    const ofWhats = await upsert({
      kind: "lid",
      lid: "100000000000006",
      chatId: "100000000000006@lid",
      notify: "Planilha no Whats",
      phoneAlt: "+5531977776666",
    });

    expect(ofWhats, "tem de reaproveitar o contato que já existia").toBe(existing);
    expect(await howManyContacts(), "não pode nascer um gêmeo").toBe(before + 1);

    const c = await read(existing);
    expect(c.wa_lid, "e passa a ser alcançável pelo lid também").toBe("100000000000006");
  });
});

describe("completes what is missing, never overwrites", () => {
  it("the name that already exists beats WhatsApp's pushName", async () => {
    const lid = "100000000000002";
    const id = await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, notify: "Nome Original" });
    await pool.query("update contacts set display_name = 'Nome Corrigido à Mão' where id = $1", [id]);

    await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, notify: "Apelido do Zap" });
    expect((await read(id)).display_name).toBe("Nome Corrigido à Mão");
  });

  it("the EMPTY name is filled — the old freeze trapped the anonymous contact forever", async () => {
    const lid = "100000000000003";
    const id = await upsert({ kind: "lid", lid, chatId: `${lid}@lid` });
    expect((await read(id)).display_name).toBeNull();

    await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, notify: "Apareceu o Nome" });
    expect((await read(id)).display_name).toBe("Apareceu o Nome");
  });

  it("the telephone that already exists is not exchanged for another that arrives later", async () => {
    const lid = "100000000000004";
    const id = await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, phoneAlt: "+5531911112222" });
    await upsert({ kind: "lid", lid, chatId: `${lid}@lid`, phoneAlt: "+5531933334444" });


    expect((await read(id)).phone_number).toBe("+5531911112222");
  });
});

describe("the legacy technical label", () => {
  it("guard `is_anonymized` protects ALONE — measured, not assumed", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source, is_anonymized, anonymized_at)
       values ($1, 'Contato 777777', 'whatsapp', true, now()) returning id`,
      [ORG],
    );
    await pool.query(backfillOfBaseline());
    expect(
      (await read(rows[0]!.id)).display_name,
      "contato ANONIMIZADO não pode ser tocado pelo backfill, mesmo casando o regex",
    ).toBe("Contato 777777");
  });

  it("the baseline backfill does NOT undo anonymization", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source, is_anonymized, anonymized_at)
       values ($1, 'Contato Anonimizado #abcd1234', 'whatsapp', true, now()) returning id`,
      [ORG],
    );
    const anonimo = rows[0]!.id;
    const { rows: r2 } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source, source_metadata)
       values ($1, 'Contato 543134@lid', 'whatsapp', '{"waha_lid":"100016970543134"}'::jsonb) returning id`,
      [ORG],
    );
    const legacy = r2[0]!.id;

    await pool.query(backfillOfBaseline());

    expect((await read(legacy)).display_name, "o rótulo técnico sai").toBeNull();
    expect(
      (await read(anonimo)).display_name,
      "o rótulo de anonimização FICA — reverter seria violar a LGPD",
    ).toBe("Contato Anonimizado #abcd1234");
  });

  it("legitimate name starting with 'Contact' is not deleted", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source)
       values ($1, 'Contato Comercial da Loja', 'manual') returning id`,
      [ORG],
    );
    await pool.query(backfillOfBaseline());
    expect((await read(rows[0]!.id)).display_name).toBe("Contato Comercial da Loja");
  });
});
