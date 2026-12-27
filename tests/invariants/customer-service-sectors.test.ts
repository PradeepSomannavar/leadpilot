import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";

import {
  seedGov,
  GOV_ORG as org,
  GOV_AGENT_A as ana,
  GOV_AGENT_B as bruno,
  GOV_MANAGER as manager,
} from "./gov-helpers";

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 3,
});
const query = (text: string, args: unknown[] = []) => pool.query(text, args);

const OTHER_ORG = "dddddddd-0000-4000-8000-000000000767";
const OTHER_USER = "dddddddd-1111-4000-8000-000000000767";

async function userLocal(user: string, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user })]);
    const result = await c.query(text, args);
    await c.query("commit");
    return result;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally {
    c.release();
  }
}

async function createSetor(organizationId: string, name: string): Promise<string> {
  const r = await query(
    "insert into attendant_sectors(organization_id,name) values($1,$2) returning id",
    [organizationId, name],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  seedGov();
  await query(
    "insert into auth.users(id,email) values($1,'setor-outra@invariant.test') on conflict(id) do nothing",
    [OTHER_USER],
  );
  await query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,'setor-outra-0801','Setor Outra','Setor Outra') on conflict(id) do nothing",
    [OTHER_ORG],
  );
  await query(
    "insert into user_organizations(user_id,organization_id,role,accepted_at) values($1,$2,'manager',now()) on conflict do nothing",
    [OTHER_USER, OTHER_ORG],
  );
});
afterAll(async () => {
  await query("delete from attendant_sectors where organization_id = any($1)", [[org, OTHER_ORG]]);
  await pool.end();
});
beforeEach(async () => {
  await query("delete from attendant_sectors where organization_id = any($1)", [[org, OTHER_ORG]]);
});

describe("service sectors (0801)", () => {
  it("each org only reads its own sectors and links (with positive control)", async () => {
    const support = await createSetor(org, "Suporte");
    await createSetor(OTHER_ORG, "Comercial");
    await query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, support, ana]);

    const ofAna = await userLocal(ana, "select organization_id from attendant_sectors");
    expect(ofAna.rows.map((r) => r.organization_id)).toEqual([org]);
    const linksOfAna = await userLocal(ana, "select count(*)::int n from attendant_sector_members");
    expect(linksOfAna.rows[0].n).toBe(1);

    const ofOther = await userLocal(OTHER_USER, "select organization_id from attendant_sectors");
    expect(ofOther.rows.map((r) => r.organization_id)).toEqual([OTHER_ORG]);
    const linksOfOther = await userLocal(OTHER_USER, "select count(*)::int n from attendant_sector_members");
    expect(linksOfOther.rows[0].n).toBe(0);
  });

  it("authenticated does not write — neither the manager nor the attendant about itself", async () => {
    const support = await createSetor(org, "Suporte");
    await expect(
      userLocal(manager, "insert into attendant_sectors(organization_id,name) values($1,'Financeiro')", [org]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      userLocal(ana, "insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, support, ana]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      userLocal(manager, "delete from attendant_sectors where id=$1", [support]),
    ).rejects.toThrow(/permission denied/);
  });

  it("name is unique per org without differentiating box and space; another org can repeat", async () => {
    await createSetor(org, "Suporte");
    await expect(createSetor(org, "  suporte ")).rejects.toMatchObject({ code: "23505" });
    await expect(createSetor(OTHER_ORG, "Suporte")).resolves.toBeTypeOf("string");
  });

  it("empty name is rejected by CHECK", async () => {
    await expect(createSetor(org, "   ")).rejects.toMatchObject({ code: "23514" });
  });

  it("the same link is not repeated (N sectors per attendant since 9062), and a sector from another org is rejected by the composite FK", async () => {
    const support = await createSetor(org, "Suporte");
    const sales = await createSetor(org, "Comercial");
    const ofOut = await createSetor(OTHER_ORG, "Finance");

    await query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, support, ana]);

    await query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, sales, ana]);

    await expect(
      query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, sales, ana]),
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, ofOut, bruno]),
    ).rejects.toMatchObject({ code: "23503" });

    await expect(
      query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3)", [org, support, OTHER_USER]),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("deleting the sector releases the attendants and preserves membership", async () => {
    const support = await createSetor(org, "Suporte");
    await query("insert into attendant_sector_members(organization_id,sector_id,user_id) values($1,$2,$3),($1,$2,$4)", [org, support, ana, bruno]);
    await query("delete from attendant_sectors where id=$1", [support]);

    const links = await query("select count(*)::int n from attendant_sector_members where organization_id=$1", [org]);
    expect(links.rows[0].n).toBe(0);
    const filiacoes = await query(
      "select count(*)::int n from user_organizations where organization_id=$1 and user_id = any($2)",
      [org, [ana, bruno]],
    );
    expect(filiacoes.rows[0].n).toBe(2);
  });
});
