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

/** Compromisso pronto para autorizar, no local e no estado de link pedidos. */
async function compromisso(local: string, meetingState: string, url: string | null) {
  const org = randomUUID();
  const id = randomUUID();
  const contact = randomUUID();
  const solicitacaoDeMeet = local === "google_meet" ? randomUUID() : null;
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Porteiro','Porteiro')",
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
       starts_at,ends_at,status,location_kind,meeting_state,meeting_url,meeting_request_id)
     values($1,$2,$3,$4,$5,'Compromisso',now()+interval '4 days',now()+interval '4 days 1 hour','confirmed',$6,$7,$8,$9)`,
    [id, org, contact, boundary.conversation_id, GOV_AGENT_A, local, meetingState, url, solicitacaoDeMeet],
  );
  return { org, id, contact, boundary, solicitacaoDeMeet };
}

/** Autoriza como `fn_meet_action` autoriza, e deixa o gatilho enfileirar. */
async function autorizarEEnfileirar(f: Awaited<ReturnType<typeof compromisso>>) {
  await pool.query(
    `update calendar_appointments set meeting_delivery = jsonb_build_object(
        'state','waiting_for_link','generation',gen_random_uuid()::text,
        'service_boundary',$2::jsonb,
        'authorized_by',jsonb_build_object('kind','user','id',$3::text))
      where id=$1`,
    [f.id, JSON.stringify(f.boundary), GOV_AGENT_A],
  );
  const { rows } = await pool.query(
    "select meeting_delivery_job_id j, meeting_delivery d from calendar_appointments where id=$1",
    [f.id],
  );
  return { job: rows[0].j as string | null, entrega: rows[0].d as Record<string, unknown> };
}

/** O que o worker faz antes de perguntar: pegar o job para si. */
async function comoOWorkerPergunta(org: string, job: string): Promise<boolean> {
  const trabalhador = `w-${randomUUID().slice(0, 8)}`;
  const { rows } = await pool.query(
    "update job_queue set status='running',locked_by=$3,locked_at=now() where organization_id=$1 and id=$2 returning locked_at::text",
    [org, job, trabalhador],
  );
  const { rows: r } = await pool.query(
    "select fn_meet_delivery_current($1,$2,$3,$4::timestamptz) ok",
    [org, job, trabalhador, rows[0].locked_at],
  );
  return r[0].ok as boolean;
}

it("⛔ compromisso PRESENCIAL passa pelo porteiro — sem link, e isso não é falta", async () => {
  const f = await compromisso("in_person", "not_requested", null);
  expect(
    f.solicitacaoDeMeet,
    "a fixture deu uma solicitação de Meet a um compromisso presencial — o caso deixa de medir o que existe",
  ).toBeNull();
  const { job, entrega } = await autorizarEEnfileirar(f);
  expect(entrega.state, "o gatilho não enfileirou — o defeito é antes do porteiro").toBe("queued");
  expect(job).toBeTruthy();
  expect(await comoOWorkerPergunta(f.org, job!)).toBe(true);
});

it("⛔ CONTROLE: com Meet e link NÃO pronto, o porteiro BARRA", async () => {
  const f = await compromisso("google_meet", "pending", null);
  const { entrega } = await autorizarEEnfileirar(f);
  expect(entrega.state, "o gatilho enfileirou reunião sem link").toBe("waiting_for_link");
  const job = randomUUID();
  await pool.query(
    `insert into job_queue(id,organization_id,contact_id,kind,payload,run_after)
     values($1,$2,$3,'transactional_delivery',jsonb_build_object(
       'appointment_id',$4::uuid,'meeting_request_id',(select meeting_request_id from calendar_appointments where id=$4::uuid),
       'delivery_generation',$5::text,'service_boundary',$6::jsonb),now())`,
    [job, f.org, f.contact, f.id, entrega.generation, JSON.stringify(f.boundary)],
  );
  await pool.query(
    "update calendar_appointments set meeting_delivery_job_id=$2, meeting_delivery=meeting_delivery||'{\"state\":\"queued\"}' where id=$1",
    [f.id, job],
  );
  expect(await comoOWorkerPergunta(f.org, job)).toBe(false);
});

it("⛔ CONTROLE: com Meet e link PRONTO, o porteiro deixa passar", async () => {
  const f = await compromisso("google_meet", "ready", "https://meet.google.com/abc-defg-hij");
  const { job, entrega } = await autorizarEEnfileirar(f);
  expect(entrega.state).toBe("queued");
  expect(await comoOWorkerPergunta(f.org, job!)).toBe(true);
});
