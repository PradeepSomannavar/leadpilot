import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_MANAGER, GOV_ORG, GOV_VIEWER, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

const ORG_B = "cccccccc-0000-4000-8000-0000000000b6";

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


async function vocabulary(org: string): Promise<{ tag: string; cor?: string }[]> {
  const r = await pool.query("select settings -> 'tags' as tags from public.organizations where id = $1", [org]);
  return (r.rows[0]?.tags ?? []) as { tag: string; cor?: string }[];
}

async function cleanVocabulary(org: string) {
  await pool.query(
    "update public.organizations set settings = coalesce(settings, '{}'::jsonb) - 'tags' where id = $1",
    [org],
  );
}

async function read(org: string) {
  const r = await actor(GOV_MANAGER, "select * from public.fn_vocabulario_de_tags($1)", [org]);
  return r.rows as { tag: string; cor: string | null; no_vocabulario: boolean }[];
}

describe("slice S6 — the color of the label", () => {
  it("the color is recorded in the vocabulary and COMES BACK through reading, with the name that was there", async () => {
    await cleanVocabulary(GOV_ORG);
    await pool.query(
      "insert into public.contacts(id,organization_id,name,display_name,tags) values($1,$2,'Da cor','Da cor',array['reclamacao']) on conflict (id) do update set tags = array['reclamacao']",
      ["cccccccc-4444-4000-8000-0000000000c6", GOV_ORG],
    );

    const r = await operate(GOV_ORG, "definir_cor", "reclamacao", null, "#e54d2e");
    expect((r.rows[0].r as { alterou: boolean }).alterou).toBe(true);

    const contadores = r.rows[0].r as { contatos: number; leads: number; conversas: number; cor: string };
    expect([contadores.contatos, contadores.leads, contadores.conversas]).toEqual([0, 0, 0]);
    expect(contadores.cor).toBe("#e54d2e");

    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "reclamacao", cor: "#e54d2e" }]);

    const row = (await read(GOV_ORG)).find((l) => l.tag === "reclamacao");
    expect(row?.cor).toBe("#e54d2e");

    expect(row?.no_vocabulario).toBe(true);
  });

  it("invalid hex is rejected (22023) and does NOT write anything", async () => {
    await cleanVocabulary(GOV_ORG);
    await operate(GOV_ORG, "definir_cor", "vip", null, "#0091ff");
    const before = await vocabulary(GOV_ORG);

    for (const bad of ["nome-verde", "#12345", "#zzzzzz", "#0091ff;"]) {
      await expect(operate(GOV_ORG, "definir_cor", "vip", null, bad)).rejects.toThrow(/cor_invalida/);

      expect(await vocabulary(GOV_ORG)).toEqual(before);
    }


    await expect(operate(GOV_ORG, "pintar", "vip", null, "#0091ff")).rejects.toThrow(/acao_invalida/);
  });

  it("'no color' is `cor null`: clears the color and KEEP the tag in the vocabulary", async () => {
    await cleanVocabulary(GOV_ORG);
    await operate(GOV_ORG, "definir_cor", "obra", null, "#12a594");
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "obra", cor: "#12a594" }]);

    const r = await operate(GOV_ORG, "definir_cor", "obra", null, null);
    expect((r.rows[0].r as { cor: string | null }).cor).toBeNull();


    const after = await vocabulary(GOV_ORG);
    expect(after).toEqual([{ tag: "obra" }]);
    expect((await read(GOV_ORG)).find((l) => l.tag === "obra")?.cor).toBeNull();
  });

  it("viewer is refused before any writing", async () => {
    await cleanVocabulary(GOV_ORG);
    await expect(
      actor(GOV_VIEWER, "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4,$5)", [
        GOV_ORG,
        "definir_cor",
        "vip",
        null,
        "#0091ff",
      ]),
    ).rejects.toThrow(/insufficient_role/);
    expect(await vocabulary(GOV_ORG)).toEqual([]);
  });

  it("the color of one organization does not appear in the other", async () => {
    await cleanVocabulary(GOV_ORG);
    await pool.query(
      "insert into public.organizations(id,slug,legal_name,display_name) values($1,'s6-org-b','S6 B','S6 B') on conflict do nothing",
      [ORG_B],
    );
    await cleanVocabulary(ORG_B);
    await pool.query(
      "insert into public.contacts(id,organization_id,name,display_name,tags) values($1,$2,'Do B','Do B',array['reclamacao']) on conflict (id) do update set tags = array['reclamacao']",
      ["cccccccc-4444-4000-8000-0000000000b6", ORG_B],
    );

    await operate(GOV_ORG, "definir_cor", "reclamacao", null, "#e54d2e");

    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "reclamacao", cor: "#e54d2e" }]);
    expect(await vocabulary(ORG_B)).toEqual([]);
    expect(await read(ORG_B)).toEqual([]);
  });

  it("rename PRESERVES the chosen color", async () => {
    await cleanVocabulary(GOV_ORG);
    await operate(GOV_ORG, "definir_cor", "promo", null, "#ab4aba");
    await operate(GOV_ORG, "renomear", "promo", "Promoção", null);

    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "Promoção", cor: "#ab4aba" }]);
  });

  it("redating the same color reports no change", async () => {


    await cleanVocabulary(GOV_ORG);
    await operate(GOV_ORG, "definir_cor", "frio", null, "#6f6f6f");
    const r = await operate(GOV_ORG, "definir_cor", "frio", null, "#6f6f6f");
    expect((r.rows[0].r as { alterou: boolean }).alterou).toBe(false);
  });

  it("Malformed `settings.tags` (scalar) does not overturn the operation — and writing fixes the data", async () => {
    await cleanVocabulary(GOV_ORG);
    await pool.query(
      "update public.organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{tags}', '\"vip\"'::jsonb) where id = $1",
      [GOV_ORG],
    );

    const errorOfRename = await operate(GOV_ORG, "renomear", "vip", "vip2", null)
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(errorOfRename ?? "").not.toMatch(/cannot extract elements from a scalar/);



    const r = await operate(GOV_ORG, "definir_cor", "reclamacao", null, "#e54d2e");
    expect((r.rows[0].r as { alterou: boolean }).alterou).toBe(true);
    expect(await vocabulary(GOV_ORG)).toEqual([{ tag: "reclamacao", cor: "#e54d2e" }]);
  });

  it("there is only ONE signature of the function — the old one is left behind", async () => {
    const r = await pool.query(
      "select p.oid::regprocedure::text as assinatura from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fn_vocabulario_de_tags_operar'",
    );
    const signatures = r.rows.map((x: { assinatura: string }) => x.assinatura);
    expect(signatures).toHaveLength(1);


    expect(signatures[0]).toMatch(/\(uuid,\s*text,\s*text,\s*text,\s*text\)$/);
  });
});
