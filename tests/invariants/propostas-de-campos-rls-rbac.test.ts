import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Rode por pnpm test:db, no banco efêmero da suíte.");
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? "54329"}/postgres`,
  max: 2,
});
const orgLocal = randomUUID();
const orgB = randomUUID();
const viewerLocal = randomUUID();
const viewerB = randomUUID();
const manager = randomUUID();
const leadLocal = randomUUID();
const leadB = randomUUID();
const proposal = randomUUID();
const proposalB = randomUUID();

beforeAll(async () => {
  for (const [org, viewer, lead, proposalLocal] of [
    [orgLocal, viewerLocal, leadLocal, proposal], [orgB, viewerB, leadB, proposalB],
  ] as const) {
    const pipeline = randomUUID();
    const stage = randomUUID();
    await pool.query(`insert into public.organizations (id,slug,legal_name,display_name)
      values ($1,$2,'Organização sintética','Prova de isolamento')`, [org, `propostas-${org}`]);
    await pool.query("insert into auth.users (id,email) values ($1,$2)", [viewer, `${viewer}@invariant.test`]);
    await pool.query(`insert into public.user_organizations (user_id,organization_id,role,accepted_at)
      values ($1,$2,'viewer',now())`, [viewer, org]);
    await pool.query(`insert into public.crm_pipelines (id,organization_id,name,slug)
      values ($1,$2,'Funil sintético','propostas-rls')`, [pipeline, org]);
    await pool.query(`insert into public.crm_stages (id,organization_id,pipeline_id,name,slug,position)
      values ($1,$2,$3,'Entrada','entrada',1000)`, [stage, org, pipeline]);
    await pool.query(`insert into public.crm_leads (id,organization_id,pipeline_id,stage_id,title)
      values ($1,$2,$3,$4,'Negócio sintético')`, [lead, org, pipeline, stage]);
    await pool.query(`insert into public.lead_field_proposals
      (id,organization_id,lead_id,campo,valor_proposto,trecho,expires_at)
      values ($1,$2,$3,'medida','1.234'::jsonb,'Trecho sintético',now()+interval '7 days')`,
    [proposalLocal, org, lead]);
  }
  await pool.query("insert into auth.users (id,email) values ($1,$2)", [manager, `${manager}@invariant.test`]);
  await pool.query(`insert into public.user_organizations (user_id,organization_id,role,accepted_at)
    values ($1,$2,'manager',now())`, [manager, orgLocal]);
});

afterAll(async () => { await pool.end(); });


async function how<T>(user: string, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal: "aal1" })]);
    return await run(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

describe("card queue: RLS and roles in real Postgres", () => {
  it.each([[viewerLocal, proposal, proposalB], [viewerB, proposalB, proposal]] as const)(
    "%s reads its own line and does not read the other tenant's", async (user, own, alheia) => {
      await how(user, async (client) => {
        const { rows } = await client.query("select id from public.lead_field_proposals where id=any($1::uuid[])", [[own, alheia]]);
        expect(rows.map((r: { id: string }) => r.id)).toEqual([own]);
      });
    },
  );

  it("viewer does not even decide for direct access to PostgREST", async () => {
    await how(viewerLocal, async (client) => {
      const r = await client.query(`update public.lead_field_proposals
        set status='dismissed',decided_at=now() where id=$1`, [proposal]);
      expect(r.rowCount).toBe(0);
    });
  });

  it("manager decides his own proposal — positive writing control", async () => {
    await how(manager, async (client) => {
      const r = await client.query(`update public.lead_field_proposals
        set status='dismissed',decided_at=now() where id=$1 returning id`, [proposal]);
      expect(r.rows).toEqual([{ id: proposal }]);
    });
  });

  it("manager does not decide on another organization's proposal", async () => {
    await how(manager, async (client) => {
      const r = await client.query(`update public.lead_field_proposals
        set status='dismissed',decided_at=now() where id=$1`, [proposalB]);
      expect(r.rowCount).toBe(0);
    });
  });

  it("INSERT without RETURNING cannot connect your own organization to someone else's business", async () => {
    await how(manager, async (client) => {
      let denied = false;
      try {


        await client.query(`insert into public.lead_field_proposals
          (organization_id,lead_id,campo,trecho,expires_at)
          values ($1,$2,'campo_cruzado','Trecho sintético',now()+interval '7 days')`, [orgLocal, leadB]);
      } catch (err) {
        expect(["42501", "23503", "23514"]).toContain((err as { code?: string }).code);
        denied = true;
      }
      expect(denied, "a RLS/FK aceitou orgA com o negócio de orgB").toBe(true);
    });
  });
});
