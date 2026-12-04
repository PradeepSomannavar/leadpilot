import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});

const orgLocal = randomUUID();
const orgB = randomUUID();
const manager = randomUUID();
const agent = randomUUID();
const offLocal = randomUUID();
const viewer = randomUUID();
const memberB = randomUUID();
const contactLocal = randomUUID();
const contact2 = randomUUID();
const contactB = randomUUID();
const pipeline = randomUUID();
const stage = randomUUID();
let leadLocal: string;

async function newLead(extra: { contact_id?: string | null; owner_user_id?: string | null } = {}): Promise<string> {
  const { rows } = await pool.query(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, contact_id, owner_user_id, owner_kind)
     values ($1, $2, $3, 'Negócio', $4, $5, case when $5::uuid is null then null else 'user' end)
     returning id`,
    [orgLocal, pipeline, stage, extra.contact_id ?? null, extra.owner_user_id ?? null],
  );
  return rows[0].id as string;
}


async function userLocal1(userLocal: string, sql: string, args: unknown[] = []) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userLocal, role: "authenticated", aal: "aal1" }),
    ]);
    const result = await client.query(sql, args);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function refusal(promise: Promise<unknown>): Promise<pg.DatabaseError> {
  try {
    await promise;
  } catch (error) {
    return error as pg.DatabaseError;
  }
  throw new Error("a escrita devia ter sido recusada e passou");
}

async function lead(id: string) {
  const { rows } = await pool.query(
    "select contact_id, owner_user_id, owner_kind, title from crm_leads where id = $1",
    [id],
  );
  return rows[0] as { contact_id: string | null; owner_user_id: string | null; owner_kind: string | null; title: string };
}

beforeAll(async () => {
  for (const u of [manager, agent, offLocal, viewer, memberB]) {
    await pool.query("insert into auth.users (id, email) values ($1, $2)", [u, `${u}@invariante.test`]);
  }
  for (const org of [orgLocal, orgB]) {
    await pool.query(
      "insert into organizations (id, slug, display_name, legal_name) values ($1, $2, 'Liga', 'Liga')",
      [org, `liga-${org.slice(0, 8)}`],
    );
  }
  for (const [org, user, role, repealed] of [
    [orgLocal, manager, "manager", false],
    [orgLocal, agent, "agent", false],
    [orgLocal, offLocal, "agent", true],
    [orgLocal, viewer, "viewer", false],
    [orgB, memberB, "admin", false],
  ] as const) {
    await pool.query(
      `insert into user_organizations (organization_id, user_id, role, accepted_at, revoked_at)
       values ($1, $2, $3, now(), case when $4 then now() else null end)`,
      [org, user, role, repealed],
    );
  }
  await pool.query(
    "insert into contacts (id, organization_id, name) values ($1, $2, 'A'), ($3, $2, 'A2'), ($4, $5, 'B')",
    [contactLocal, orgLocal, contact2, contactB, orgB],
  );
  await pool.query(
    "insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil', $3)",
    [pipeline, orgLocal, "funil"],
  );
  await pool.query(
    "insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values ($1, $2, $3, 'Novo', 'novo', 1000)",
    [stage, orgLocal, pipeline],
  );
  leadLocal = await newLead({ contact_id: contactLocal, owner_user_id: agent });
});

afterAll(() => pool.end());

describe("PATCH directly to the table, as authenticated (the bank's REST path)", () => {
  it("contact from ANOTHER organization: declined with PT404, and the lead does not change", async () => {
    const error = await refusal(
      userLocal1(manager, "update crm_leads set contact_id = $1 where id = $2", [contactB, leadLocal]),
    );
    expect(error.code).toBe("PT404");
    expect((await lead(leadLocal)).contact_id).toBe(contactLocal);
  });

  it("the refusal does not say whether the id exists in another organization: same answer as a non-existent uuid", async () => {
    const ofB = await refusal(
      userLocal1(manager, "update crm_leads set contact_id = $1 where id = $2", [contactB, leadLocal]),
    );
    const nonexistent = await refusal(
      userLocal1(manager, "update crm_leads set contact_id = $1 where id = $2", [randomUUID(), leadLocal]),
    );
    expect([nonexistent.code, nonexistent.message, nonexistent.detail ?? null]).toEqual([
      ofB.code,
      ofB.message,
      ofB.detail ?? null,
    ]);
    expect(ofB.message).not.toContain(contactB);
  });

  it("person responsible for ANOTHER organization: refused with PT422", async () => {
    const error = await refusal(
      userLocal1(manager, "update crm_leads set owner_user_id = $1 where id = $2", [memberB, leadLocal]),
    );
    expect(error.code).toBe("PT422");
    expect((await lead(leadLocal)).owner_user_id).toBe(agent);
  });

  it("responsible person disconnected or viewer of the organization itself: refused with PT422", async () => {
    for (const owner of [offLocal, viewer]) {
      const error = await refusal(
        userLocal1(manager, "update crm_leads set owner_user_id = $1 where id = $2", [owner, leadLocal]),
      );
      expect(error.code).toBe("PT422");
    }
  });

  it("Direct INSERT with contact from B is also refused", async () => {
    const error = await refusal(
      userLocal1(
        manager,
        "insert into crm_leads (organization_id, pipeline_id, stage_id, title, contact_id) values ($1, $2, $3, 'X', $4)",
        [orgLocal, pipeline, stage, contactB],
      ),
    );
    expect(error.code).toBe("PT404");
  });

  it("contact and person responsible for the OWN organization: pass", async () => {
    await userLocal1(manager, "update crm_leads set contact_id = $1, owner_user_id = $2 where id = $3", [
      contact2,
      manager,
      leadLocal,
    ]);
    const after = await lead(leadLocal);
    expect([after.contact_id, after.owner_user_id]).toEqual([contact2, manager]);
  });

  it("resending the person responsible that the lead ALREADY has, even when disconnected, does not stop editing", async () => {
    const id = await newLead({ owner_user_id: agent });

    await pool.query(
      "update user_organizations set revoked_at = now() where organization_id = $1 and user_id = $2",
      [orgLocal, agent],
    );
    try {
      await userLocal1(manager, "update crm_leads set title = 'Renomeado', owner_user_id = $1 where id = $2", [
        agent,
        id,
      ]);
      expect((await lead(id)).title).toBe("Renomeado");
    } finally {
      await pool.query(
        "update user_organizations set revoked_at = null where organization_id = $1 and user_id = $2",
        [orgLocal, agent],
      );
    }
  });
});

describe("RPC fn_nascer_lead_da_conversa, as authenticated", () => {
  const be = (contact: string) =>
    userLocal1(
      manager,
      "select public.fn_nascer_lead_da_conversa($1, $2, $3, $4, 'Conversa', 'whatsapp') as id",
      [orgLocal, contact, pipeline, stage],
    );

  it("contact from ANOTHER organization: declined, and no leads are born", async () => {
    const error = await refusal(be(contactB));
    expect(error.code).toBe("PT404");
    const { rows } = await pool.query("select count(*)::int as n from crm_leads where contact_id = $1", [contactB]);
    expect(rows[0].n).toBe(0);
  });

  it("contact from the organization itself: the lead is born", async () => {
    const contactNew = randomUUID();
    await pool.query("insert into contacts (id, organization_id, name) values ($1, $2, 'Novo')", [contactNew, orgLocal]);
    const { rows } = await be(contactNew);
    expect(rows[0].id).toEqual(expect.any(String));
  });
});

describe("healing the cross-links that already exist", () => {
  const MIGRATION = join(
    process.cwd(),
    "supabase",
    "migrations",
    "20260924070000_0403_lead_so_liga_a_propria_empresa.sql",
  );
  const cure = () => {
    const text = readFileSync(MIGRATION, "utf8");
    const start = text.indexOf("-- 1 · cura");
    const end = text.indexOf("-- 2 · gatilho");
    if (start < 0 || end < 0) throw new Error("seções da migration 0403 não encontradas");
    return text.slice(start, end);
  };
  const activitiesOfCure = async (id: string) =>
    (
      await pool.query(
        "select count(*)::int as n from crm_lead_activities where lead_id = $1 and type = 'lead_edited' and actor_kind = 'system'",
        [id],
      )
    ).rows[0].n as number;

  it("cancels contact and the person responsible from outside, preserves the disconnected person, and is idempotent", async () => {

    await pool.query("alter table crm_leads disable trigger trg_lead_so_liga_a_propria_empresa");
    let crossed: string, off: string;
    try {
      crossed = await newLead({ contact_id: contactB, owner_user_id: memberB });
      off = await newLead({ contact_id: contactLocal, owner_user_id: offLocal });
    } finally {
      await pool.query("alter table crm_leads enable trigger trg_lead_so_liga_a_propria_empresa");
    }

    await pool.query(cure());

    expect(await lead(crossed)).toMatchObject({ contact_id: null, owner_user_id: null, owner_kind: null });
    expect(await activitiesOfCure(crossed)).toBe(2);

    expect(await lead(off)).toMatchObject({ contact_id: contactLocal, owner_user_id: offLocal });
    expect(await activitiesOfCure(off)).toBe(0);

    await pool.query(cure());
    expect(await activitiesOfCure(crossed)).toBe(2);
  });
});
