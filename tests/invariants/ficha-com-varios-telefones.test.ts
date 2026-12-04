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
  max: 4,
});

const ORG = "9041a000-0000-4000-8000-000000000001";
const ORG_B = "9041a000-0000-4000-8000-000000000002";

let seq = 0;
function uid(): string {
  seq += 1;
  return `9041c000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

async function contact(args: {
  org?: string;
  phone?: string | null;
  lid?: string | null;
  campos?: Record<string, unknown>;
  criadoEm?: string;
}): Promise<string> {
  const id = uid();
  await pool.query(
    `insert into contacts (id, organization_id, phone_number, source_metadata, custom_fields, created_at)
     values ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()))`,
    [
      id,
      args.org ?? ORG,
      args.phone ?? null,
      args.lid ? { waha_lid: args.lid } : {},
      args.campos ?? {},
      args.criadoEm ?? null,
    ],
  );
  return id;
}

async function extra(contactId: string, phone: string, opts: { org?: string; lid?: string } = {}) {
  await pool.query(
    `insert into contact_phones (organization_id, contact_id, phone_number, wa_lid)
     values ($1, $2, $3, $4)`,
    [opts.org ?? ORG, contactId, phone, opts.lid ?? null],
  );
}

async function upsert(args: { org?: string; phone?: string | null; lid?: string | null }) {
  const { rows } = await pool.query<{ id: string }>(
    "select public.fn_upsert_wa_contact($1, $2, $3, $4, $5, $6) as id",
    [args.org ?? ORG, args.lid ? "lid" : "phone", args.phone ?? null, args.lid ?? null, null, null],
  );
  return rows[0]!.id;
}

async function merge(primary: string, secundarios: string[]) {
  const { rows } = await pool.query<{ r: Record<string, unknown> }>(
    "select public.fn_mesclar_contatos($1, $2, $3) as r",
    [ORG, primary, secundarios],
  );
  return rows[0]!.r;
}

async function recordsLive(org = ORG): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*) as n from contacts where organization_id = $1 and is_merged_into is null",
    [org],
  );
  return Number(rows[0]!.n);
}

async function codeOfError(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "sem_codigo";
  }
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-9041-telefones-a"],
    [ORG_B, "org-9041-telefones-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Telefones LTDA', 'Telefones') on conflict (id) do nothing`,
      [id, slug],
    );
  }


  const { rows } = await pool.query<{ t: string | null }>(
    "select to_regclass('public.contact_phones')::text as t",
  );
  if (rows[0]?.t !== "contact_phones") throw new Error("contact_phones não chegou ao banco");
});

afterAll(async () => {
  await pool.query("delete from organizations where id in ($1, $2)", [ORG, ORG_B]);
  await pool.end();
});

describe("the type of number", () => {


  it.each([
    ["+551533334444", "fixo"],
    ["+5515999998888", "celular"],
    ["+551599998888", "celular"],
    ["+14155550100", "outro"],
  ])("%s → %s", async (number, type) => {
    const { rows } = await pool.query<{ t: string }>("select public.fn_tipo_do_telefone($1) as t", [number]);
    expect(rows[0]!.t).toBe(type);
  });

  it("the new record gets the type and 'WhatsApp: I don't know' without anyone asking", async () => {
    const id = await contact({ phone: "+551533330001" });
    const { rows } = await pool.query<{ phone_type: string; phone_whatsapp: string }>(
      "select phone_type, phone_whatsapp from contacts where id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ phone_type: "fixo", phone_whatsapp: "nao_sei" });
  });

  it("filling in the forms that already existed does not affect updated_at", async () => {
    const id = await contact({ phone: "+5515999990002" });

    await pool.query("alter table contacts disable trigger trg_contacts_updated_at");
    try {
      await pool.query(
        "update contacts set phone_type = null, phone_whatsapp = null, updated_at = '2020-01-01T00:00:00Z' where id = $1",
        [id],
      );
    } finally {
      await pool.query("alter table contacts enable trigger trg_contacts_updated_at");
    }
    const sql = fs.readFileSync(path.join(process.cwd(), "supabase/baseline.sql"), "utf8");
    const blocks = sql.match(/do \$preencher_tipo\$[\s\S]*?\$preencher_tipo\$;/g);
    if (!blocks || blocks.length !== 1) {
      throw new Error(`esperava 1 bloco de preenchimento no baseline, achei ${blocks?.length ?? 0}`);
    }
    await pool.query(blocks[0]!);
    const { rows } = await pool.query<{ phone_type: string; updated_at: Date }>(
      "select phone_type, updated_at from contacts where id = $1",
      [id],
    );
    expect(rows[0]!.phone_type).toBe("celular");

    expect(rows[0]!.updated_at.toISOString()).toBe("2020-01-01T00:00:00.000Z");
  });
});

describe("a number, a living record", () => {
  it("the same number as an extra two tokens — also without the ninth digit — is rejected", async () => {
    const a = await contact({ phone: "+5515999990101" });
    const b = await contact({ phone: "+5515999990102" });
    await extra(a, "+5515999990103");

    expect(await codeOfError(extra(b, "+551599990103"))).toBe("23505");
  });

  it("extra from one form and main from another is refused, in both orders", async () => {
    const a = await contact({ phone: "+5515999990201" });
    await extra(a, "+5515999990202");
    expect(await codeOfError(contact({ phone: "+551599990202" }))).toBe("23505");

    const c = await contact({ phone: "+5515999990203" });
    const d = await contact({ phone: "+5515999990204" });
    expect(await codeOfError(extra(d, "+5515999990203"))).toBe("23505");
    expect(c).not.toBe(d);
  });

  it("the tombstone number does not block", async () => {
    const stays = await contact({ phone: "+5515999990301" });
    const leaves = await contact({ phone: "+5515999990302" });
    await merge(stays, [leaves]);


    const other = await contact({ phone: "+5515999990303" });
    await pool.query("delete from contact_phones where organization_id = $1 and contact_id = $2", [ORG, stays]);
    await extra(other, "+5515999990302");
    const { rows } = await pool.query<{ contact_id: string }>(
      "select contact_id from contact_phones where organization_id = $1 and phone_number = '+5515999990302'",
      [ORG],
    );
    expect(rows.map((r) => r.contact_id)).toEqual([other]);
  });

  it("two recordings at the same time, one with and one without the ninth digit: one passes, the other 23505", async () => {
    const a = await contact({ phone: "+5515999990401" });
    const b = await contact({ phone: "+5515999990402" });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    try {
      await c1.query("begin");
      await c1.query(
        "insert into contact_phones (organization_id, contact_id, phone_number) values ($1, $2, '+5515999990403')",
        [ORG, a],
      );
      await c2.query("begin");

      const second = c2
        .query("update contacts set phone_number = '+551599990403' where id = $1", [b])
        .then(() => null)
        .catch((e: { code?: string }) => e.code ?? "sem_codigo");
      await new Promise((r) => setTimeout(r, 300));
      await c1.query("commit");

      expect(await second).toBe("23505");
      await c2.query("rollback");
    } finally {
      c1.release();
      c2.release();
    }
  });

  it("extra from one organization does not match the message of another", async () => {
    const a = await contact({ phone: "+5515999990501" });
    await extra(a, "+5515999990502");
    const beforeB = await recordsLive(ORG_B);
    const id = await upsert({ org: ORG_B, phone: "+5515999990502" });
    expect(id).not.toBe(a);
    expect(await recordsLive(ORG_B)).toBe(beforeB + 1);
  });
});

describe("the message that arrives finds the plug for the extra", () => {
  it("by the extra number, without lid: the same chip, and the lid of the main one does not change", async () => {
    const id = await contact({ phone: "+5515999990601", lid: "90416010000001" });
    await extra(id, "+5515999990602");
    const before = await recordsLive();


    expect(await upsert({ phone: "+5515999990602" })).toBe(id);
    expect(await recordsLive()).toBe(before);
  });

  it("for the extra with a new lid: the lid stays with the extra, not the main", async () => {
    const id = await contact({ phone: "+5515999990701", lid: "90417010000001" });
    await extra(id, "+5515999990702");

    expect(await upsert({ phone: "+5515999990702", lid: "90417020000002@lid" })).toBe(id);

    const { rows } = await pool.query<{ wa_lid: string; extra_lid: string; whatsapp: string }>(
      `select c.wa_lid, t.wa_lid as extra_lid, t.whatsapp
         from contacts c join contact_phones t on t.contact_id = c.id
        where c.id = $1`,
      [id],
    );

    expect(rows[0]).toEqual({ wa_lid: "90417010000001", extra_lid: "90417020000002", whatsapp: "sim" });
  });

  it("just with the handle of an already known extra: his record", async () => {
    const id = await contact({ phone: "+5515999990801" });
    await extra(id, "+5515999990802", { lid: "90418020000002" });

    expect(await upsert({ lid: "90418020000002@lid" })).toBe(id);
  });

  it("the number that is already an extra number from ANOTHER record becomes the conflict_phone, not the main one", async () => {
    const owner = await contact({ phone: "+5515999990901" });
    await extra(owner, "+5515999990902");
    const other = await contact({ lid: "90419030000003" });

    expect(await upsert({ phone: "+5515999990902", lid: "90419030000003" })).toBe(other);
    const { rows } = await pool.query<{ phone_number: string | null; conflito: string | null }>(
      "select phone_number, source_metadata->>'telefone_em_conflito' as conflito from contacts where id = $1",
      [other],
    );
    expect(rows[0]).toEqual({ phone_number: null, conflito: "+5515999990902" });
  });
});

describe("the join stores the numbers and fields", () => {
  it("the absorbed number becomes extra and his next message falls on the record that was left", async () => {
    const stays = await contact({ phone: "+5515999991001", lid: "90411010000001", criadoEm: "2026-01-01" });
    const leaves = await contact({ phone: "+5515999991002", criadoEm: "2026-02-01" });
    await merge(stays, [leaves]);
    const before = await recordsLive();

    expect(await upsert({ phone: "+5515999991002" })).toBe(stays);
    expect(await recordsLive()).toBe(before);

    const { rows } = await pool.query<{ origem: string; tipo: string }>(
      "select origem, tipo from contact_phones where organization_id = $1 and contact_id = $2",
      [ORG, stays],
    );
    expect(rows).toEqual([{ origem: "fusao", tipo: "celular" }]);
  });

  it("both with their own lid: the absorbed one’s lid goes along with its number", async () => {
    const stays = await contact({ phone: "+5515999991101", lid: "90411110000001", criadoEm: "2026-01-01" });
    const leaves = await contact({ phone: "+5515999991102", lid: "90411120000002", criadoEm: "2026-02-01" });
    await merge(stays, [leaves]);


    expect(await upsert({ lid: "90411120000002@lid" })).toBe(stays);
    const { rows } = await pool.query<{ wa_lid: string }>("select wa_lid from contacts where id = $1", [stays]);
    expect(rows[0]!.wa_lid).toBe("90411110000001");
  });

  it("the plug that is left without a telephone: the one of the absorbed becomes the main one, not an extra", async () => {
    const stays = await contact({ criadoEm: "2026-01-01" });
    const leaves = await contact({ phone: "+5515999991202", lid: "90411220000002", criadoEm: "2026-02-01" });
    await merge(stays, [leaves]);
    const { rows } = await pool.query<{ phone_number: string; wa_lid: string; extras: string }>(
      `select c.phone_number, c.wa_lid,
              (select count(*) from contact_phones t where t.organization_id = c.organization_id and t.contact_id = c.id)::text as extras
         from contacts c where c.id = $1`,
      [stays],
    );
    expect(rows[0]).toEqual({ phone_number: "+5515999991202", wa_lid: "90411220000002", extras: "0" });
  });

  it("the extra from what is absorbed goes to what remains; the repeated number is not on the tombstone or in nao_repontado", async () => {
    const stays = await contact({ phone: "+5515999991301", criadoEm: "2026-01-01" });


    await pool.query("alter table contacts disable trigger trg_contacts_um_numero_uma_ficha");
    let leaves: string;
    try {
      leaves = await contact({ phone: "+551599991301", criadoEm: "2026-02-01" });
    } finally {
      await pool.query("alter table contacts enable trigger trg_contacts_um_numero_uma_ficha");
    }
    await extra(leaves, "+5515999991303");

    const r = await merge(stays, [leaves]);
    expect(r.nao_repontado).toEqual({});

    const { rows } = await pool.query<{ contact_id: string; phone_number: string }>(
      "select contact_id, phone_number from contact_phones where organization_id = $1 and contact_id in ($2, $3) order by phone_number",
      [ORG, stays, leaves],
    );
    expect(rows).toEqual([{ contact_id: stays, phone_number: "+5515999991303" }]);
  });

  it("custom_fields: the missing key enters; the repeated one gets the token that remains", async () => {
    const stays = await contact({ phone: "+5515999991401", campos: { cidade: "A" }, criadoEm: "2026-01-01" });
    const exits1 = await contact({ phone: "+5515999991402", campos: { cidade: "B", porte: "grande" }, criadoEm: "2026-02-01" });
    const exits2 = await contact({ phone: "+5515999991403", campos: { porte: "pequeno", setor: "x" }, criadoEm: "2026-03-01" });
    await merge(stays, [exits1, exits2]);
    const { rows } = await pool.query<{ custom_fields: Record<string, string> }>(
      "select custom_fields from contacts where id = $1",
      [stays],
    );

    expect(rows[0]!.custom_fields).toEqual({ cidade: "A", porte: "grande", setor: "x" });
  });
});

describe("LGPD: anonymization reaches extras", () => {
  it("deletes the extras and the prospecting candidate married by the EXTRA number", async () => {
    const target = await contact({ phone: "+5515999991501" });
    await extra(target, "+5515999991502");
    const campaign = uid();
    const cand = uid();
    await pool.query(
      `insert into prospecting_campaigns (id, organization_id, request_id, name, search)
       values ($1, $2, gen_random_uuid(), 'Campanha 9041', '{}'::jsonb)`,
      [campaign, ORG],
    );

    await pool.query(
      `insert into prospecting_candidates (id, organization_id, campaign_id, place_id, phone, data, status)
       values ($1, $2, $3, 'place-9041', '+551599991502', jsonb_build_object('key','place-9041','phone','+551599991502'), 'skipped')`,
      [cand, ORG, campaign],
    );

    await pool.query("select public.fn_lgpd_cascade_redact_contact($1, $2, gen_random_uuid())", [ORG, target]);

    const { rows: extras } = await pool.query(
      "select 1 from contact_phones where organization_id = $1 and contact_id = $2",
      [ORG, target],
    );
    expect(extras).toHaveLength(0);
    const { rows } = await pool.query<{ phone: string | null }>(
      "select phone from prospecting_candidates where id = $1",
      [cand],
    );

    expect(rows[0]!.phone).toBeNull();
  });
});
