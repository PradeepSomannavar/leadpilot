import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ??
    `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});

const org = randomUUID();
const manager = randomUUID();
const bruna = randomUUID();
const caio = randomUUID();
const duda = randomUUID();
const revoked = randomUUID();
const otherOrg = randomUUID();
const ofOut = randomUUID();

async function withUser<T>(run: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: manager, role: "authenticated", aal: "aal1" }),
    ]);
    const r = await run(client);
    await client.query("commit");
    return r;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function appointment(): Promise<string> {
  const id = randomUUID();
  const start = new Date(Date.now() + 3 * 3_600_000);
  await pool.query(
    "insert into calendar_appointments(id,organization_id,owner_user_id,title,starts_at,ends_at,status,time_zone,team_guest_user_ids) values($1,$2,$3,'Com a equipe',$4,$5,'confirmed','America/Sao_Paulo',$6::uuid[])",
    [id, org, manager, start, new Date(start.getTime() + 3_600_000), [bruna, caio]],
  );
  return id;
}

async function row(id: string) {
  const r = await pool.query(
    "select team_guest_user_ids, revision, google_local_revision from calendar_appointments where id=$1",
    [id],
  );
  return r.rows[0] as {
    team_guest_user_ids: string[];
    revision: string;
    google_local_revision: string;
  };
}

function changes(id: string, review: number, patch: Record<string, unknown>) {
  return withUser((db) =>
    db.query("select fn_appointment_change($1,$2,$3,$4)", [org, id, review, patch]),
  );
}

beforeAll(async () => {
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Equipe na edição','Equipe na edição')",
    [org],
  );
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Outra','Outra')",
    [otherOrg],
  );
  for (const user of [manager, bruna, caio, duda, revoked, ofOut]) {
    await pool.query("insert into auth.users(id,email) values($1,$2)", [
      user,
      `${user}@invariant.test`,
    ]);
  }
  await pool.query(
    "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'manager',now())",
    [org, manager],
  );
  for (const member of [bruna, caio, duda]) {
    await pool.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'agent',now())",
      [org, member],
    );
  }
  await pool.query(
    "insert into user_organizations(organization_id,user_id,role,accepted_at,revoked_at) values($1,$2,'agent',now(),now())",
    [org, revoked],
  );
  await pool.query(
    "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'agent',now())",
    [otherOrg, ofOut],
  );
});
afterAll(() => pool.end());

describe("appointment team is editable by transition RPC (#4006)", () => {
  it("change the list, save it, and the Google stamp goes without changing the CAS review", async () => {
    const id = await appointment();
    const before = await row(id);

    await changes(id, 1, { team_guest_user_ids: [bruna, duda] });

    const after = await row(id);
    expect(after.team_guest_user_ids).toEqual([bruna, duda]);
    expect(Number(after.revision)).toBe(1);
    expect(Number(after.google_local_revision)).toBe(Number(before.google_local_revision) + 1);
  });

  it("`[]` uninvites everyone and also goes to Google", async () => {
    const id = await appointment();
    const before = await row(id);

    await changes(id, 1, { team_guest_user_ids: [] });

    const after = await row(id);
    expect(after.team_guest_user_ids).toEqual([]);
    expect(Number(after.google_local_revision)).toBe(Number(before.google_local_revision) + 1);
  });

  it("patch WITHOUT key preserves list: absent is not empty", async () => {
    const id = await appointment();
    const before = await row(id);

    await changes(id, 1, { notes: "só a observação" });

    const after = await row(id);
    expect(after.team_guest_user_ids).toEqual([bruna, caio]);
    expect(after.google_local_revision).toBe(before.google_local_revision);
  });

  it("the change coming from Google does not reach the list", async () => {
    const id = await appointment();

    await expect(
      pool.query("select fn_appointment_change_core($1,$2,1,$3,true,'{}'::jsonb)", [
        org,
        id,
        { team_guest_user_ids: [] },
      ]),
    ).rejects.toThrow(/google_patch_forbidden/);

    expect((await row(id)).team_guest_user_ids).toEqual([bruna, caio]);
  });

  it("old revision is PT409 and the list does not change", async () => {
    const id = await appointment();

    await expect(changes(id, 99, { team_guest_user_ids: [duda] })).rejects.toMatchObject({
      code: "PT409",
    });

    expect((await row(id)).team_guest_user_ids).toEqual([bruna, caio]);
  });

  it.each([
    ["uma lista", () => bruna],
    ["um objeto", () => ({ id: bruna })],
    ["nulo no lugar da lista", () => null],
    ["um nulo na lista", () => [bruna, null]],
    ["um id que não é uuid", () => ["bruna"]],
    ["mais de 20 ids", () => Array.from({ length: 21 }, () => bruna)],
    ["quem saiu da organização", () => [bruna, revoked]],
    ["quem é de outra organização", () => [bruna, ofOut]],
    ["quem nunca foi da organização", () => [randomUUID()]],
  ])("list refuses %s with named error, and nothing changes", async (name, value) => {
    const id = await appointment();

    await expect(changes(id, 1, { team_guest_user_ids: value() })).rejects.toMatchObject({
      code: "22023",
      message: expect.stringContaining("appointment_team_guests_invalid"),
    });

    expect((await row(id)).team_guest_user_ids).toEqual([bruna, caio]);
  });
});
