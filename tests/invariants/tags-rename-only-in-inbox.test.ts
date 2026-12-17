import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GOV_CONTACT_1,
  GOV_CONTACT_2,
  GOV_CONV_CLAIM,
  GOV_CONV_UNASSIGNED,
  GOV_LEAD,
  GOV_MANAGER,
  GOV_ORG,
  seedGov,
} from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

beforeAll(() => {
  seedGov();
});

afterAll(() => pool.end());

async function actor(user: string | null, sql: string, args: unknown[] = []) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(user ? "set local role authenticated" : "set local role anon");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: user, role: user ? "authenticated" : "anon", aal: "aal2" }),
    ]);
    const r = await client.query(sql, args);
    await client.query("commit");
    return r;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

function operate(org: string, action: string, tag: string, destination: string | null, color: string | null) {
  return actor(
    GOV_MANAGER,
    "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4,$5) as r",
    [org, action, tag, destination, color],
  );
}

type Return = { alterou: boolean; juntou: boolean; contatos: number; conversas: number };


async function tagsOf(
  table: "contacts" | "crm_leads" | "conversations",
  id: string,
): Promise<string[]> {
  const r = await pool.query(`select tags from public.${table} where id = $1`, [id]);
  return (r.rows[0]?.tags ?? []) as string[];
}


async function vocabulary(): Promise<{ tag: string; cor?: string }[]> {
  const r = await pool.query("select settings -> 'tags' as tags from public.organizations where id = $1", [
    GOV_ORG,
  ]);
  return (r.rows[0]?.tags ?? []) as { tag: string; cor?: string }[];
}

async function seed() {
  await pool.query(
    "update public.organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{tags}', $2::jsonb) where id = $1",
    [GOV_ORG, JSON.stringify([{ tag: "prospecting", cor: "#ab4aba" }])],
  );
  await pool.query("update public.contacts set tags = array['prospecting','vip'] where id = $1", [GOV_CONTACT_1]);
  await pool.query("update public.contacts set tags = array['prospecting'] where id = $1", [GOV_CONTACT_2]);
  await pool.query("update public.conversations set tags = array['prospecting'] where id = $1", [GOV_CONV_UNASSIGNED]);
  await pool.query("update public.conversations set tags = array['prospecting','urgente'] where id = $1", [GOV_CONV_CLAIM]);
  await pool.query("update public.crm_leads set tags = array['prospecting'] where id = $1", [GOV_LEAD]);
}


async function contactsInFilter(tag: string): Promise<number> {
  const r = await pool.query(
    "select count(*)::int as n from public.contacts where organization_id = $1 and tags @> array[$2]::text[]",
    [GOV_ORG, tag],
  );
  return r.rows[0].n as number;
}


async function spellingsInUse(key: string): Promise<string[]> {
  const r = await pool.query(
    "select tag from public.fn_tags_de_conversa_em_uso($1) where lower(tag) = $2",
    [GOV_ORG, key],
  );
  return r.rows.map((l: { tag: string }) => l.tag as string);
}

describe("rename only in the box: prospecting -> Prospecting (issue #3507)", () => {
  it("contact and conversation remain in lowercase, the filter finds both contacts and there is only ONE spelling in use", async () => {
    await seed();

    const r = await operate(GOV_ORG, "renomear", "prospecting", "Prospecting", null);
    expect((r.rows[0].r as Return).alterou).toBe(true);


    expect(await tagsOf("contacts", GOV_CONTACT_1)).toEqual(["prospecting", "vip"]);
    expect(await tagsOf("contacts", GOV_CONTACT_2)).toEqual(["prospecting"]);
    expect(await tagsOf("conversations", GOV_CONV_CLAIM)).toEqual(["prospecting", "urgente"]);
    expect(await tagsOf("conversations", GOV_CONV_UNASSIGNED)).toEqual(["prospecting"]);


    expect(await contactsInFilter("prospecting")).toBe(2);


    expect(await spellingsInUse("prospecting")).toEqual(["prospecting"]);


    expect(await vocabulary()).toEqual([{ tag: "Prospecting", cor: "#ab4aba" }]);


    expect(await tagsOf("crm_leads", GOV_LEAD)).toEqual(["Prospecting"]);

    const page = await pool.query("select public.fn_vocabulario_de_tags_pagina($1,'',0,50) as r", [GOV_ORG]);
    const rows = (
      page.rows[0].r as { items: { tag: string; uso_em_contatos: number; uso_em_conversas: number }[] }
    ).items.filter((l) => l.tag.toLowerCase() === "prospecting");
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.uso_em_contatos).toBe(2);
    expect(row?.uso_em_conversas).toBe(2);
    expect(row?.tag).toBe("Prospecting");
  });

  it("case-only rename also preserves accented tag spellings and filter matches", async () => {
    await seed();
    await operate(GOV_ORG, "renomear", "prospecting", "prospecção", null);
    await operate(GOV_ORG, "renomear", "prospecção", "Prospecção", null);

    expect(await tagsOf("contacts", GOV_CONTACT_1)).toEqual(["prospecção", "vip"]);
    expect(await tagsOf("contacts", GOV_CONTACT_2)).toEqual(["prospecção"]);
    expect(await tagsOf("conversations", GOV_CONV_CLAIM)).toEqual(["prospecção", "urgente"]);
    expect(await contactsInFilter("prospecção")).toBe(2);
    expect(await spellingsInUse("prospecção")).toEqual(["prospecção"]);
    expect(await vocabulary()).toEqual([{ tag: "Prospecção", cor: "#ab4aba" }]);
    expect(await tagsOf("crm_leads", GOV_LEAD)).toEqual(["Prospecção"]);
  });

  it("POSITIVE CONTROL: really different destiny and in tiny change in the three tables", async () => {
    await seed();

    await operate(GOV_ORG, "renomear", "prospecting", "qualified", null);

    expect(await tagsOf("contacts", GOV_CONTACT_1)).toEqual(["qualified", "vip"]);
    expect(await tagsOf("conversations", GOV_CONV_CLAIM)).toEqual(["qualified", "urgente"]);
    expect(await tagsOf("crm_leads", GOV_LEAD)).toEqual(["qualified"]);
    expect(await contactsInFilter("qualified")).toBe(2);
    expect(await vocabulary()).toEqual([{ tag: "qualified", cor: "#ab4aba" }]);
  });

  it("the SAME defect with another name: 'Qualified' destination writes lower case in contact and conversation, and the box in business", async () => {
    await seed();

    await operate(GOV_ORG, "renomear", "prospecting", "Qualified", null);

    expect(await tagsOf("contacts", GOV_CONTACT_1)).toEqual(["qualified", "vip"]);
    expect(await tagsOf("conversations", GOV_CONV_CLAIM)).toEqual(["qualified", "urgente"]);
    expect(await contactsInFilter("qualified")).toBe(2);
    expect(await tagsOf("crm_leads", GOV_LEAD)).toEqual(["Qualified"]);
    expect(await vocabulary()).toEqual([{ tag: "Qualified", cor: "#ab4aba" }]);
  });

  it("outside of vocabulary, the Tags screen shows the TYPED spelling, not the lower case of the contact", async () => {
    await seed();
    await pool.query(
      "update public.organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{tags}', '[]'::jsonb) where id = $1",
      [GOV_ORG],
    );
    await pool.query("update public.contacts set tags = array['obra-norte'] where id = $1", [GOV_CONTACT_1]);
    await pool.query("update public.crm_leads set tags = array['obra-norte'] where id = $1", [GOV_LEAD]);

    const r = await operate(GOV_ORG, "renomear", "obra-norte", "OBRA-NORTE", null);
    expect((r.rows[0].r as Return).alterou).toBe(true);
    expect(await tagsOf("contacts", GOV_CONTACT_1)).toEqual(["obra-norte"]);
    expect(await tagsOf("crm_leads", GOV_LEAD)).toEqual(["OBRA-NORTE"]);

    const page = await pool.query("select public.fn_vocabulario_de_tags_pagina($1,'obra-norte',0,50) as r", [GOV_ORG]);
    const rows = (
      page.rows[0].r as { items: { tag: string; no_vocabulario: boolean; uso_em_contatos: number }[] }
    ).items;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.no_vocabulario).toBe(false);
    expect(rows[0]?.uso_em_contatos).toBe(1);
    expect(rows[0]?.tag).toBe("OBRA-NORTE");
  });

  it("renaming to a name that already exists continues to join the vocabulary entries and prompt (`juntou`)", async () => {
    await seed();
    await pool.query(
      "update public.organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{tags}', $2::jsonb) where id = $1",
      [GOV_ORG, JSON.stringify([{ tag: "prospecting", cor: "#ab4aba" }, { tag: "vip" }])],
    );

    const r = await operate(GOV_ORG, "renomear", "prospecting", "vip", null);
    const returnValue = r.rows[0].r as Return;

    expect(returnValue.juntou).toBe(true);
    expect(await vocabulary()).toEqual([{ tag: "vip", cor: "#ab4aba" }]);
    expect(await tagsOf("contacts", GOV_CONTACT_1)).toEqual(["vip"]);
    expect(await tagsOf("conversations", GOV_CONV_CLAIM)).toEqual(["vip", "urgente"]);
  });
});
