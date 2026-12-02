import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { seedGov, GOV_AGENT_A, GOV_AGENT_B, GOV_VIEWER } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});
const orgLocal = randomUUID(),
  orgB = randomUUID();
async function fixture(org: string, owner: string | null) {
  const id = randomUUID(),
    conn = randomUUID(),
    cal = randomUUID();
  if (owner) {
    await pool.query(
      "insert into calendar_connections(id,organization_id,user_id,provider,account_email,status) values($1,$2,$3,'google_calendar',$4,'healthy')",
      [conn, org, owner, `${conn}@invariant.test`],
    );
    await pool.query(
      "insert into calendar_connection_calendars(id,organization_id,connection_id,external_calendar_id,name,is_destination,counts_for_conflicts,access_role) values($1,$2,$3,'local','Local',true,true,'owner')",
      [cal, org, conn],
    );
  }
  await pool.query(
    "insert into calendar_appointments(id,organization_id,owner_user_id,title,starts_at,ends_at,google_next_attempt_at) values($1,$2,$3,'Local',now()+interval '3 days',now()+interval '3 days 1 hour',now()+interval '1 day')",
    [id, org, owner],
  );
  return { id, conn, cal, org, owner };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
let a: Fixture, b: Fixture, otherOwner: Fixture, unowned: Fixture;
beforeAll(async () => {
  await seedGov();
  for (const org of [orgLocal, orgB])
    await pool.query(
      "insert into organizations(id,slug,display_name,legal_name) values($1,$2,'ACL Google','ACL Google')",
      [org, `google-acl-${org}`],
    );
  for (const [org, user, role] of [
    [orgLocal, GOV_AGENT_A, "agent"],
    [orgLocal, GOV_AGENT_B, "agent"],
    [orgLocal, GOV_VIEWER, "viewer"],
    [orgB, GOV_AGENT_B, "agent"],
  ]) {
    await pool.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,$3,now())",
      [org, user, role],
    );
  }
  a = await fixture(orgLocal, GOV_AGENT_A);
  b = await fixture(orgB, GOV_AGENT_B);
  otherOwner = await fixture(orgLocal, GOV_AGENT_B);
  unowned = await fixture(orgLocal, null);
});
afterAll(() => pool.end());
async function actor(
  user: string | null,
  statement: string,
  args: unknown[],
  sameTransactionDue?: string,
  aal = "aal1",
) {
  const client = await pool.connect();
  try {
    await client.query("begin");


    if (sameTransactionDue)
      await client.query(
        "update calendar_appointments set google_next_attempt_at=now() where id=$1",
        [sameTransactionDue],
      );
    await client.query(user ? "set local role authenticated" : "set local role anon");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify(user ? { sub: user, role: "authenticated", aal } : { role: "anon" }),
    ]);
    const result = await client.query(statement, args);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
async function revisions(org: string, owner: string) {
  return JSON.stringify(
    (
      await pool.query(
        "select id connection_id,calendar_selection_revision::text revision from calendar_connections where organization_id=$1 and user_id=$2 order by id",
        [org, owner],
      )
    ).rows,
  );
}
async function snapshot() {
  const result = await pool.query(
    "select jsonb_build_object('appointments',(select jsonb_agg(to_jsonb(a) order by id) from calendar_appointments a where organization_id=any($1::uuid[])),'calendars',(select jsonb_agg(to_jsonb(k) order by id) from calendar_connection_calendars k where organization_id=any($1::uuid[])),'connections',(select jsonb_agg(to_jsonb(c) order by id) from calendar_connections c where organization_id=any($1::uuid[]))) state",
    [[orgLocal, orgB]],
  );
  return result.rows[0].state;
}
const selection = "select fn_google_selection($1,$2,$3,$4)";
const resolves = "select fn_google_resolve($1,$2,'1','1',null,'retry')";
it("Selection MFA maintains no factor allowed and requires aal2 after verified registration", async () => {
  const factor = randomUUID();
  await actor(a.owner, selection, [a.org, await revisions(a.org, a.owner!), [a.cal], a.cal]);
  await pool.query("insert into auth.mfa_factors(id,user_id,status,factor_type) values($1,$2,'verified','totp')", [factor, a.owner]);
  try {
    const args = [a.org, await revisions(a.org, a.owner!), [], a.cal];
    const before = await snapshot();
    await expect(actor(a.owner, selection, args, undefined, "aal1")).rejects.toMatchObject({ code: "42501" });
    expect(await snapshot()).toEqual(before);
    await actor(a.owner, selection, args, undefined, "aal2");
    expect((await pool.query("select counts_for_conflicts from calendar_connection_calendars where id=$1", [a.cal])).rows[0].counts_for_conflicts).toBe(false);
    expect(await revisions(a.org, a.owner!)).not.toBe(args[1]);
  } finally { await pool.query("delete from auth.mfa_factors where id=$1", [factor]); }
});

it.each(["retry", "local"])("MFA of resolution %s denies without effect and accepts the same factor with aal2", async choice => {
  const f = await fixture(orgLocal, GOV_AGENT_A), factor = randomUUID();
  await actor(f.owner, resolves, [f.org, f.id]);

  const conflict = { revision: "1", local_revision: "1", etag: "remote", remote: { title: "Remoto", starts_at: "2030-01-01T12:00:00Z", ends_at: "2030-01-01T13:00:00Z", time_zone: "UTC", status: "confirmed" } };
  if (choice !== "retry") await pool.query("update calendar_appointments set google_conflict=$2,google_etag='remote' where id=$1", [f.id, conflict]);
  await pool.query("update calendar_appointments set google_next_attempt_at=now()+interval '1 day' where id=$1", [f.id]);
  const query = "select fn_google_resolve($1,$2,'1','1',$3,$4)";
  const args = [f.org, f.id, choice === "retry" ? null : "remote", choice];
  await pool.query("insert into auth.mfa_factors(id,user_id,status,factor_type) values($1,$2,'verified','totp')", [factor, f.owner]);
  try {
    const before = await snapshot();
    await expect(actor(f.owner, query, args, undefined, "aal1")).rejects.toMatchObject({ code: "42501" });
    expect(await snapshot()).toEqual(before);
    await actor(f.owner, query, args, undefined, "aal2");
    const after = (await pool.query("select google_next_attempt_at<=now() due,google_conflict from calendar_appointments where id=$1", [f.id])).rows[0];
    expect(after.due).toBe(true);
    if (choice === "local") expect(after.google_conflict.resolution).toEqual({ choice, actor_id: f.owner });
  } finally { await pool.query("delete from auth.mfa_factors where id=$1", [factor]); }
});

it.each(["A", "B"])("agent owner %s selects and rearms through the session itself", async (which) => {
  const f = which === "A" ? a : b;
  await actor(f.owner, selection, [f.org, await revisions(f.org, f.owner!), [], f.cal]);
  expect(
    (
      await pool.query(
        "select counts_for_conflicts from calendar_connection_calendars where id=$1",
        [f.cal],
      )
    ).rows[0].counts_for_conflicts,
  ).toBe(false);
  await actor(f.owner, resolves, [f.org, f.id]);
  expect(
    (
      await pool.query(
        "select google_next_attempt_at<=now() due from calendar_appointments where id=$1",
        [f.id],
      )
    ).rows[0].due,
  ).toBe(true);
});
it.each(["viewer", "cross_org", "other_owner", "anon"])(
  "selection refuses %s no effect",
  async (kind) => {
    const user = kind === "anon" ? null : kind === "viewer" ? GOV_VIEWER : GOV_AGENT_A;
    const org = kind === "cross_org" ? orgB : orgLocal;
    const target = kind === "cross_org" ? b : kind === "other_owner" ? otherOwner : a;
    const before = await snapshot();
    await expect(
      actor(user, selection, [org, await revisions(org, GOV_AGENT_A), [], target.cal]),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await snapshot()).toEqual(before);
  },
);
it.each(["viewer", "cross_org", "other_owner", "anon"])(
  "resolves refusal %s no effect",
  async (kind) => {
    const user = kind === "anon" ? null : kind === "viewer" ? GOV_VIEWER : GOV_AGENT_A;
    const target = kind === "cross_org" ? b : kind === "other_owner" ? otherOwner : a;
    const before = await snapshot();
    await expect(actor(user, resolves, [target.org, target.id])).rejects.toMatchObject({
      code: "42501",
    });
    expect(await snapshot()).toEqual(before);
  },
);
it.each([false, true])(
  "resolve requires non-null owner, same term already equal to transaction=%s",
  async (sameDue) => {
    const before = await snapshot();
    await expect(
      actor(GOV_AGENT_A, resolves, [orgLocal, unowned.id], sameDue ? unowned.id : undefined),
    ).rejects.toThrow("google_resolution_forbidden");
    expect(await snapshot()).toEqual(before);
  },
);
