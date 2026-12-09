import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { guardServiceEffect, requireCurrentAutonomousTurn, withServiceJob } from "@/lib/customer-service/fronteira-server";
import type { JobRow } from "@/lib/agent-engine/queue/queue";
import { errorReason, sql } from "./psql-transporte";

const ORG = "39260001-0000-4000-8000-000000000001";
const CONTACT = "39260001-0000-4000-8000-000000000002";
const SESSION = "39260001-0000-4000-8000-000000000003";
const CONVERSATION = "39260001-0000-4000-8000-000000000004";
const OWNER = "39260001-0000-4000-8000-000000000005";
const PIPELINE = "39260001-0000-4000-8000-000000000006";
const STAGE_OPENING = "39260001-0000-4000-8000-000000000007";
const STAGE_QUALIFIED = "39260001-0000-4000-8000-000000000008";
const LEAD = "39260001-0000-4000-8000-000000000009";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});
afterAll(() => pool.end());

function value(query: string): number {
  return Number(sql(query).trim().split("\n").at(-1));
}


async function shiftCurrent(): Promise<JobRow> {
  return (
    await pool.query<JobRow>(
      "select *, locked_at::text as claim_acquired_at from job_queue where organization_id=$1 and status='running' order by created_at limit 1",
      [ORG],
    )
  ).rows[0]!;
}

function seedShift(status = "running") {
  sql(`insert into public.job_queue (organization_id, contact_id, kind, status, payload, locked_by, locked_at)
    values ('${ORG}', '${CONTACT}', 'inbound_turn', '${status}',
      jsonb_build_object('service_boundary', jsonb_build_object(
        'organization_id', '${ORG}', 'contact_id', '${CONTACT}', 'conversation_id', '${CONVERSATION}',
        'service_revision', 1, 'demanda_id', null, 'demanda_revision', null)),
      ${status === "running" ? "'worker-turno'" : "null"}, ${status === "running" ? "now()" : "null"});`);
}


function assignWithOrigin(jobId: string, reason = "transfer") {
  sql(
    `select public.fn_conversation_assign('${ORG}', '${CONVERSATION}', '${OWNER}', '${reason}', null, false, '${jobId}');`,
  );
}


function assumePerson(reason = "claim") {
  sql(`set role authenticated;
    select set_config('request.jwt.claims','{"sub":"${OWNER}"}',false);
    select public.fn_conversation_assign('${ORG}','${CONVERSATION}','${OWNER}','${reason}',null,false);`);
}


async function writesOfShift() {
  await guardServiceEffect();
  await pool.query("update public.crm_leads set stage_id=$1 where id=$2", [STAGE_QUALIFIED, LEAD]);
  await guardServiceEffect();
  await pool.query(
    `insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, title, body)
     values ($1,$2,$3,'engine','runtime_nativo','requested_human',
       'Cliente quer falar com uma pessoa',
       'A IA tentou resolver pelo autoatendimento e passou a conversa para o time.')`,
    [ORG, CONTACT, CONVERSATION],
  );
}

function stageOfCard(): string {
  return sql(`select stage_id from public.crm_leads where id='${LEAD}';`);
}

function handoffs(): number {
  return value(
    `select count(*) from public.passagens_de_atendimento where organization_id='${ORG}' and conversation_id='${CONVERSATION}';`,
  );
}

beforeAll(() => {
  sql(`insert into auth.users (id,email) values ('${OWNER}','turno-3926@invariant.test') on conflict do nothing;
    insert into public.organizations (id,slug,legal_name,display_name) values ('${ORG}','turno-3926','Turno','Turno') on conflict do nothing;
    insert into public.user_organizations (user_id,organization_id,role,accepted_at) values ('${OWNER}','${ORG}','agent',now()) on conflict do nothing;
    insert into public.contacts (id,organization_id,display_name) values ('${CONTACT}','${ORG}','Cliente fictício') on conflict do nothing;
    insert into public.channel_sessions (id,organization_id,waha_session_name,webhook_secret_encrypted)
      values ('${SESSION}','${ORG}','turno-3926','\\x00'::bytea) on conflict do nothing;
    insert into public.conversations (id,organization_id,contact_id,channel_session_id,status)
      values ('${CONVERSATION}','${ORG}','${CONTACT}','${SESSION}','open') on conflict do nothing;
    insert into public.crm_pipelines (id,organization_id,name,slug) values ('${PIPELINE}','${ORG}','Funil','funil-3926') on conflict do nothing;
    insert into public.crm_stages (id,organization_id,pipeline_id,name,slug,position)
      values ('${STAGE_OPENING}','${ORG}','${PIPELINE}','Abertura','abertura-3926',1),
             ('${STAGE_QUALIFIED}','${ORG}','${PIPELINE}','Qualificado','qualificado-3926',2)
      on conflict do nothing;
    insert into public.crm_leads (id,organization_id,pipeline_id,stage_id,contact_id,title)
      values ('${LEAD}','${ORG}','${PIPELINE}','${STAGE_OPENING}','${CONTACT}','Negócio fictício')
      on conflict do nothing;`);
});

beforeEach(() => {
  sql(`delete from public.job_queue where organization_id='${ORG}';
    delete from public.passagens_de_atendimento where organization_id='${ORG}';
    delete from public.conversation_assignment_events where organization_id='${ORG}';
    update public.conversations set assigned_to_user_id=null, assigned_to_user_name=null, assignee_kind=null,
      bot_silenced_until=null, last_handoff_at=null, status='open' where id='${CONVERSATION}';
    update public.crm_leads set stage_id='${STAGE_OPENING}' where id='${LEAD}';`);
});

describe("#3926 — assigning one's own turn does not overturn the turn", () => {
  it("RACE (assignment confirms before): stage moves, passage is born and the conversation is assigned", async () => {
    seedShift();
    const job = await shiftCurrent();



    assignWithOrigin(job.id);


    await withServiceJob(pool, job, writesOfShift);

    expect(stageOfCard()).toBe(STAGE_QUALIFIED);
    expect(handoffs()).toBe(1);
    expect(
      value(
        `select count(*) from public.conversations where id='${CONVERSATION}' and assigned_to_user_id='${OWNER}';`,
      ),
    ).toBe(1);

    expect(
      value(`select count(*) from public.job_queue where id='${job.id}' and status='running';`),
    ).toBe(1);
    await expect(requireCurrentAutonomousTurn(pool, job)).resolves.toBeUndefined();
  });

  it("ISSUE ORDER (assignment last): the three things of the shift are recorded", async () => {
    seedShift();
    const job = await shiftCurrent();

    await withServiceJob(pool, job, writesOfShift);
    assignWithOrigin(job.id);

    expect(stageOfCard()).toBe(STAGE_QUALIFIED);
    expect(handoffs()).toBe(1);
    expect(
      value(
        `select count(*) from public.conversations where id='${CONVERSATION}' and assigned_to_user_id='${OWNER}';`,
      ),
    ).toBe(1);
    expect(
      value(`select count(*) from public.job_queue where id='${job.id}' and status='running';`),
    ).toBe(1);
  });

  it("OPPOSITE SIDE: A PERSON taking over the screen continues to revoke the turn", async () => {
    seedShift();
    const job = await shiftCurrent();

    assumePerson("claim");

    expect(
      value(
        `select count(*) from public.job_queue where id='${job.id}' and status='failed'
          and last_error='conversation_command_taken' and locked_at is null and locked_by is null;`,
      ),
    ).toBe(1);
    await expect(requireCurrentAutonomousTurn(pool, job)).rejects.toThrow("service_boundary_stale");

    await expect(withServiceJob(pool, job, writesOfShift)).rejects.toThrow("service_boundary_stale");
    expect(stageOfCard()).toBe(STAGE_OPENING);
    expect(handoffs()).toBe(0);
  });

  it("OPPOSITE SIDE (transfer by another person): also revokes", async () => {
    seedShift();
    const job = await shiftCurrent();

    assumePerson("transfer");

    expect(
      value(`select count(*) from public.job_queue where id='${job.id}' and status='failed';`),
    ).toBe(1);
    await expect(requireCurrentAutonomousTurn(pool, job)).rejects.toThrow("service_boundary_stale");
  });

  it("savings are FOR JOB: another living turn of the same conversation remains revoked", async () => {
    seedShift();
    const job = await shiftCurrent();

    seedShift("pending");

    assignWithOrigin(job.id);

    expect(
      value(`select count(*) from public.job_queue where id='${job.id}' and status='running';`),
    ).toBe(1);
    expect(
      value(
        `select count(*) from public.job_queue where organization_id='${ORG}' and id<>'${job.id}' and status='failed';`,
      ),
    ).toBe(1);
  });

  it("person session CANNOT get rid of the revocation by passing the shift job", async () => {
    seedShift();
    const job = await shiftCurrent();

    expect(() =>
      sql(`set role authenticated;
        select set_config('request.jwt.claims','{"sub":"${OWNER}"}',false);
        select public.fn_conversation_assign('${ORG}','${CONVERSATION}','${OWNER}','claim',null,false,'${job.id}');`),
    ).toThrow(/source_job_requires_runtime_caller/);


    expect(
      value(
        `select count(*) from public.conversations where id='${CONVERSATION}' and assigned_to_user_id is null;`,
      ),
    ).toBe(1);
    expect(
      value(`select count(*) from public.job_queue where id='${job.id}' and status='running';`),
    ).toBe(1);
  });

  it("the fact of assignment stores the originating job — and is null when the person assigning it is people", async () => {
    seedShift();
    const job = await shiftCurrent();

    assignWithOrigin(job.id);
    expect(
      sql(
        `select coalesce(source_job_id::text,'-') from public.conversation_assignment_events
          where organization_id='${ORG}' and conversation_id='${CONVERSATION}' and reason='transfer';`,
      ),
    ).toBe(job.id);

    sql(`delete from public.job_queue where organization_id='${ORG}';
      update public.conversations set assigned_to_user_id=null, assigned_to_user_name=null,
        assignee_kind=null, bot_silenced_until=null, status='open' where id='${CONVERSATION}';`);
    assumePerson("claim");
    expect(
      sql(
        `select coalesce(source_job_id::text,'-') from public.conversation_assignment_events
          where organization_id='${ORG}' and conversation_id='${CONVERSATION}' and reason='claim';`,
      ),
    ).toBe("-");
  });

  it("instrument control: the trigger is the only thing that changes the job (without assignment, everything passes)", async () => {
    seedShift();
    const job = await shiftCurrent();
    await withServiceJob(pool, job, writesOfShift);
    expect(stageOfCard()).toBe(STAGE_QUALIFIED);
    expect(handoffs()).toBe(1);
    expect(() => errorReason(new Error("x"))).not.toThrow();
  });
});
