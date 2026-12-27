import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { seedGov, GOV_MANAGER, GOV_ORG, GOV_VIEWER } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

const ORG_B = "cccccccc-0000-4000-8000-0000000000b4";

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

function operate(org: string, action: string, tag: string, destination: string | null) {
  return actor(
    GOV_MANAGER,
    "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4) as r",
    [org, action, tag, destination],
  );
}

async function tagsOf(table: "contacts" | "crm_leads" | "conversations", id: string) {
  const r = await pool.query(`select tags from public.${table} where id = $1`, [id]);
  return (r.rows[0]?.tags ?? []) as string[];
}

describe("slice S4 — tag vocabulary", () => {
  it("renaming in one organization does not affect the other (two orgs, same label)", async () => {
    await pool.query(
      "insert into public.organizations(id,slug,legal_name,display_name) values($1,'s4-org-b','S4 B','S4 B') on conflict do nothing",
      [ORG_B],
    );
    await pool.query(
      "insert into public.contacts(id,organization_id,name,display_name,tags) values($1,$2,'Sem S4','Sem S4',array['reclamacao']) on conflict (id) do update set tags = array['reclamacao']",
      ["cccccccc-3333-4000-8000-0000000000b4", ORG_B],
    );
    await pool.query(
      "insert into public.contacts(id,organization_id,name,display_name,tags) values($1,$2,'Da S4','Da S4',array['reclamacao']) on conflict (id) do update set tags = array['reclamacao']",
      ["cccccccc-3333-4000-8000-0000000000c4", GOV_ORG],
    );

    const r = await operate(GOV_ORG, "renomear", "reclamacao", "atendimento");
    expect(Number((r.rows[0].r as { contatos: number }).contatos)).toBeGreaterThanOrEqual(1);

    expect(await tagsOf("contacts", "cccccccc-3333-4000-8000-0000000000c4")).toEqual(["atendimento"]);


    expect(await tagsOf("contacts", "cccccccc-3333-4000-8000-0000000000b4")).toEqual(["reclamacao"]);
  });

  it("joining 'vip' and 'VIP' leaves one, without repetition in the array", async () => {
    await pool.query(
      "update public.crm_leads set tags = array['vip','VIP','obra'] where organization_id = $1",
      [GOV_ORG],
    );
    await operate(GOV_ORG, "juntar", "vip", "VIP");

    const rows = await pool.query(
      "select tags from public.crm_leads where organization_id = $1",
      [GOV_ORG],
    );
    for (const row of rows.rows) {
      const tags = row.tags as string[];
      const equal = tags.filter((tag) => tag.toLowerCase() === "vip");
      expect(equal).toEqual(["VIP"]);
      expect(new Set(tags.map((tag) => tag.toLowerCase())).size).toBe(tags.length);
    }
  });

  it("joining two DIFFERENT key labels does not cause the label to be repeated", async () => {
    await pool.query(
      "update public.crm_leads set tags = array['VIP','obra'] where organization_id = $1",
      [GOV_ORG],
    );
    await operate(GOV_ORG, "juntar", "obra", "VIP");

    const rows = await pool.query(
      "select tags from public.crm_leads where organization_id = $1",
      [GOV_ORG],
    );
    for (const row of rows.rows) {
      expect(row.tags as string[]).toEqual(["VIP"]);
    }
  });

  it("renaming preserves ALL rule actions, not just those of the add_tag type", async () => {
    const rule = "cccccccc-7777-4000-8000-000000000002";
    await pool.query(
      `insert into public.automation_rules(id,organization_id,name,trigger_event,actions)
       values($1,$2,'Regra de dois tipos','message.received',
              '[{"type":"add_tag","config":{"tags":["promo"]}},{"type":"assign_owner","config":{"user_id":"${GOV_MANAGER}"}}]'::jsonb)
       on conflict (id) do update set actions = excluded.actions`,
      [rule, GOV_ORG],
    );

    await operate(GOV_ORG, "renomear", "promo", "Promoção");

    const after = await pool.query("select actions from public.automation_rules where id = $1", [rule]);
    const actions = after.rows[0].actions as Array<{ type: string; config?: { tags?: string[] } }>;
    expect(actions).toHaveLength(2);
    expect(actions[0]?.config?.tags).toEqual(["Promoção"]);

    expect(actions[1]?.type).toBe("assign_owner");
  });

  it("delete removes it from the arrays and DOES NOT delete the add_tag rule (it only tells you how many are left)", async () => {
    const rule = "cccccccc-7777-4000-8000-000000000001";
    await pool.query(
      `insert into public.automation_rules(id,organization_id,name,trigger_event,actions)
       values($1,$2,'Regra da S4','message.received','[{"type":"add_tag","config":{"tags":["vip"]}}]'::jsonb)
       on conflict (id) do update set actions = excluded.actions`,
      [rule, GOV_ORG],
    );

    const r = await operate(GOV_ORG, "excluir", "vip", null);
    expect(Number((r.rows[0].r as { regras: number }).regras)).toBeGreaterThanOrEqual(1);

    const after = await pool.query("select actions from public.automation_rules where id = $1", [rule]);
    const actions = after.rows[0].actions as Array<{ config?: { tags?: string[] } }>;
    expect(actions[0]?.config?.tags).toEqual(["vip"]);
  });

  describe("the rule that REMOVES the tag (remove_tag)", () => {
    async function ruleThatRemoves(id: string, label: string) {
      await pool.query(
        `insert into public.automation_rules(id,organization_id,name,trigger_event,actions)
         values($1,$2,'Regra que tira','message.received',$3::jsonb)
         on conflict (id) do update set actions = excluded.actions`,
        [
          id,
          GOV_ORG,
          JSON.stringify([{ type: "remove_tag", config: { tags: [label], destino: "contato" } }]),
        ],
      );
    }
    const actionsOf = async (id: string) =>
      (await pool.query("select actions from public.automation_rules where id = $1", [id])).rows[0]
        .actions as Array<{ config: { tags: string[]; destino?: string } }>;

    it("rename rewrites the rule and keeps its destination", async () => {
      const rule = "cccccccc-7777-4000-8000-000000000003";
      await ruleThatRemoves(rule, "tira-velha");

      const r = await operate(GOV_ORG, "renomear", "tira-velha", "tira-nova");

      expect(Number((r.rows[0].r as { regras: number }).regras)).toBe(1);
      expect((await actionsOf(rule))[0]?.config).toEqual({ tags: ["tira-nova"], destino: "contato" });
    });

    it("delete account the rule and DO NOT delete it", async () => {
      const rule = "cccccccc-7777-4000-8000-000000000004";
      await ruleThatRemoves(rule, "tira-excluir");

      const r = await operate(GOV_ORG, "excluir", "tira-excluir", null);

      expect(Number((r.rows[0].r as { regras: number }).regras)).toBe(1);
      expect((await actionsOf(rule))[0]?.config.tags).toEqual(["tira-excluir"]);
    });

    it("the tag page counts the rule", async () => {
      await ruleThatRemoves("cccccccc-7777-4000-8000-000000000005", "tira-pagina");

      const r = await actor(GOV_MANAGER, "select public.fn_vocabulario_de_tags_pagina($1,$2) as r", [
        GOV_ORG,
        "tira-pagina",
      ]);

      expect((r.rows[0].r as { items: Array<{ tag: string; em_regras: number }> }).items).toMatchObject([
        { tag: "tira-pagina", em_regras: 1 },
      ]);
    });
  });

  it("viewer is refused before any writing", async () => {
    await expect(
      actor(GOV_VIEWER, "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4)", [
        GOV_ORG,
        "excluir",
        "obra",
        null,
      ]),
    ).rejects.toThrow(/insufficient_role/);
  });

  it("anon does not reach the function", async () => {
    await expect(
      actor(null, "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4)", [
        GOV_ORG,
        "excluir",
        "obra",
        null,
      ]),
    ).rejects.toThrow(/permission denied|insufficient_role/);
  });
});
