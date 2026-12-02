import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { criarOrigemDeFollowup } from "./followup-service-origin";
import { seedGov, GOV_AGENT_A } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});
beforeAll(() => seedGov());
afterAll(() => pool.end());


async function alreadySent() {
  const org = randomUUID();
  const id = randomUUID();
  const contact = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Remarcar','Remarcar')",
    [org],
  );
  await pool.query(
    "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'agent',now())",
    [org, GOV_AGENT_A],
  );
  await pool.query(
    "insert into contacts(id,organization_id,name,display_name) values($1,$2,'Cliente','Cliente')",
    [contact, org],
  );
  const boundary = await criarOrigemDeFollowup(pool, org, contact);
  await pool.query(
    `insert into calendar_appointments(id,organization_id,contact_id,conversation_id,owner_user_id,title,
       starts_at,ends_at,status,location_kind,meeting_state,meeting_url,meeting_request_id,meeting_delivery)
     values($1,$2,$3,$4,$5::uuid,'Reunião',now()+interval '4 days',now()+interval '4 days 1 hour','confirmed',
       'google_meet','ready','https://meet.google.com/abc-defg-hij',gen_random_uuid(),
       jsonb_build_object('state','sent','generation',gen_random_uuid()::text,'service_boundary',$6::jsonb,
                          'authorized_by',jsonb_build_object('kind','user','id',$5::uuid::text)))`,
    [id, org, contact, boundary.conversation_id, GOV_AGENT_A, JSON.stringify(boundary)],
  );
  return { org, id, contact };
}

const delivery = async (id: string) =>
  (await pool.query("select meeting_delivery d from calendar_appointments where id=$1", [id]))
    .rows[0].d as Record<string, unknown>;

it("⛔ changing the TIME of an appointment already sent requeues the correction", async () => {
  const f = await alreadySent();
  await pool.query(
    "update calendar_appointments set starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day' where id=$1",
    [f.id],
  );
  const d = await delivery(f.id);
  expect(d.motivo).toBe("remarcado");
  expect(["waiting_for_link", "queued", "stale"]).toContain(d.state);
});

it("⛔ change the FUSE too — it’s the other field that goes into the text", async () => {
  const f = await alreadySent();
  await pool.query("update calendar_appointments set time_zone='America/Manaus' where id=$1", [
    f.id,
  ]);
  expect((await delivery(f.id)).motivo).toBe("remarcado");
});

it("⛔ just changing the TITLE doesn’t do anything", async () => {


  const f = await alreadySent();
  await pool.query("update calendar_appointments set title='Outro nome' where id=$1", [f.id]);
  const d = await delivery(f.id);
  expect(d.state).toBe("sent");
  expect(d.motivo).toBeUndefined();
});

it("⛔ CANCELED appointment does not receive correction", async () => {


  const f = await alreadySent();
  await pool.query(
    "update calendar_appointments set status='cancelled',cancelled_at=now(),starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day' where id=$1",
    [f.id],
  );
  expect((await delivery(f.id)).motivo).toBeUndefined();
});

it("⛔ ANTI-REPETITION: two reschedulings in a row leave ONE job alive", async () => {

  const f = await alreadySent();
  await pool.query(
    "update calendar_appointments set starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day' where id=$1",
    [f.id],
  );
  await pool.query(
    "update calendar_appointments set starts_at=starts_at+interval '2 days',ends_at=ends_at+interval '2 days' where id=$1",
    [f.id],
  );
  const vivos = await pool.query(
    "select id from job_queue where organization_id=$1 and kind='transactional_delivery' and status in ('pending','running')",
    [f.org],
  );
  expect(vivos.rowCount).toBeLessThanOrEqual(1);
});

it("CONTROL: appointment that was NEVER sent is not corrected when rescheduled", async () => {


  const f = await alreadySent();
  await pool.query("update calendar_appointments set meeting_delivery='{}'::jsonb where id=$1", [
    f.id,
  ]);
  await pool.query(
    "update calendar_appointments set starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day' where id=$1",
    [f.id],
  );
  expect((await delivery(f.id)).motivo).toBeUndefined();
});
