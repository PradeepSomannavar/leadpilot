import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});
afterAll(() => pool.end());

async function fixture(customFields: Record<string, unknown> = {}) {
  const org = randomUUID();
  const pipeline = randomUUID();
  const stage = randomUUID();
  const lead = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Anotação','Anotação')",
    [org],
  );
  await pool.query(
    "insert into crm_pipelines(id,organization_id,name,slug) values($1::uuid,$2,'Funil',$1::text)",
    [pipeline, org],
  );
  await pool.query(
    "insert into crm_stages(id,organization_id,pipeline_id,name,slug,position) values($1,$2,$3,'Entrada','entrada',1)",
    [stage, org, pipeline],
  );
  await pool.query(
    "insert into crm_leads(id,organization_id,pipeline_id,stage_id,title,custom_fields) values($1,$2,$3,$4,'Negócio',$5)",
    [lead, org, pipeline, stage, customFields],
  );
  return { org, lead };
}

const write = "select public.fn_lead_anotar_campos($1,$2,$3::jsonb) as campos";
const read = async (lead: string) =>
  (await pool.query("select custom_fields from crm_leads where id=$1", [lead])).rows[0].custom_fields;

async function waitingLock(observer: pg.PoolClient, pid: number) {
  await expect
    .poll(
      async () => {
        const r = (
          await observer.query("select wait_event_type from pg_stat_activity where pid=$1", [pid])
        ).rows[0];
        return r?.wait_event_type === "Lock";
      },
      { timeout: 5000, interval: 20 },
    )
    .toBe(true);
}

it("the second annotation WAITS for the first to confirm and adds on top of it", async () => {
  const f = await fixture();
  const a = await pool.connect();
  const b = await pool.connect();
  const observer = await pool.connect();
  const bpid = (await b.query("select pg_backend_pid() pid")).rows[0].pid;
  try {
    await a.query("begin; set local statement_timeout='10s'");
    await b.query("begin; set local statement_timeout='10s'");


    await a.query(write, [f.org, f.lead, JSON.stringify({ orcamento: "5000" })]);


    const pending = b.query(write, [f.org, f.lead, JSON.stringify({ prazo: "30 days" })]);
    await waitingLock(observer, bpid);

    await a.query("commit");
    const response = await pending;
    await b.query("commit");


    expect(response.rows[0].campos).toEqual({ orcamento: "5000", prazo: "30 days" });
    expect(await read(f.lead)).toEqual({ orcamento: "5000", prazo: "30 days" });
  } finally {
    await a.query("rollback").catch(() => undefined);
    await b.query("rollback").catch(() => undefined);
    a.release();
    b.release();
    observer.release();
  }
});

it("preserves what already existed and overwrites only the repeated key", async () => {
  const f = await fixture({ antigo: "fica", trocado: "velho" });

  await pool.query(write, [f.org, f.lead, JSON.stringify({ trocado: "novo", extra: "1" })]);

  expect(await read(f.lead)).toEqual({ antigo: "fica", trocado: "novo", extra: "1" });
});

it("lead from ANOTHER organization returns null and does not record anything", async () => {
  const owner = await fixture({ intacto: "sim" });
  const other = await fixture();

  const r = await pool.query(write, [other.org, owner.lead, JSON.stringify({ invasor: "x" })]);

  expect(r.rows[0].campos).toBeNull();
  expect(await read(owner.lead)).toEqual({ intacto: "sim" });
});

it("refuses anyone who doesn't send an object", async () => {
  const f = await fixture();

  for (const invalido of ["[1,2]", '"texto"', "null"]) {
    await expect(pool.query(write, [f.org, f.lead, invalido])).rejects.toMatchObject({ code: "22023" });
  }
  expect(await read(f.lead)).toEqual({});
});

it("neither anon nor authenticated execute the role — only service_role", async () => {
  const f = await fixture();

  for (const role of ["anon", "authenticated"]) {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(`set local role ${role}`);
      await expect(c.query(write, [f.org, f.lead, "{}"])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await c.query("rollback");
      c.release();
    }
  }
});
