import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";
import { seedGov, GOV_AGENT_A } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});
beforeAll(() => seedGov());
afterAll(() => pool.end());

async function appointment(local: string, meetingState: string) {
  const org = randomUUID();
  const id = randomUUID();
  const contact = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'SemMeet','SemMeet')",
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
  const boundary = await createOrigemDeFollowup(pool, org, contact);
  await pool.query(
    `insert into calendar_appointments(id,organization_id,contact_id,conversation_id,owner_user_id,title,
       starts_at,ends_at,status,location_kind,meeting_state)
     values($1,$2,$3,$4,$5,'Visita',now()+interval '4 days',now()+interval '4 days 1 hour','confirmed',$6,$7)`,
    [id, org, contact, boundary.conversation_id, GOV_AGENT_A, local, meetingState],
  );
  return { org, id, contact, boundary };
}


async function authorize(f: Awaited<ReturnType<typeof appointment>>) {
  await pool.query(
    `update calendar_appointments set meeting_delivery = jsonb_build_object(
        'state','waiting_for_link','generation',gen_random_uuid()::text,
        'service_boundary',$2::jsonb,
        'authorized_by',jsonb_build_object('kind','user','id',$3::text))
      where id=$1`,
    [f.id, JSON.stringify(f.boundary), GOV_AGENT_A],
  );
  return (await pool.query("select meeting_delivery d from calendar_appointments where id=$1", [f.id]))
    .rows[0].d as Record<string, unknown>;
}

it("⛔ PRESENTIAL appointment enters the queue — don’t wait for a link that doesn’t exist", async () => {
  const f = await appointment("in_person", "not_requested");
  const d = await authorize(f);
  expect(d.state).toBe("queued");
});

it("⛔ and a real job is born for him", async () => {
  const f = await appointment("in_person", "not_requested");
  await authorize(f);
  const jobs = await pool.query(
    "select id from job_queue where organization_id=$1 and kind='transactional_delivery'",
    [f.org],
  );
  expect(jobs.rowCount).toBe(1);
});

it("⛔ CONTROL: with Meet and link NOT ready, keep waiting", async () => {


  const f = await appointment("google_meet", "pending");
  const d = await authorize(f);
  expect(d.state).toBe("waiting_for_link");
  const jobs = await pool.query(
    "select id from job_queue where organization_id=$1 and kind='transactional_delivery'",
    [f.org],
  );
  expect(jobs.rowCount).toBe(0);
});

it("CONTROL: CANCELED appointment does not enter the queue, with or without Meet", async () => {
  const f = await appointment("in_person", "not_requested");
  await pool.query(
    "update calendar_appointments set status='cancelled',cancelled_at=now() where id=$1",
    [f.id],
  );
  await authorize(f);
  const jobs = await pool.query(
    "select id from job_queue where organization_id=$1 and kind='transactional_delivery' and status in ('pending','running')",
    [f.org],
  );
  expect(jobs.rowCount).toBe(0);
});
