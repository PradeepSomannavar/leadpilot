import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { GOV_CONTACT_1, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const LEAD = "cccccccc-7777-4000-8000-000000000001";
const LEAD_B = "cccccccc-7777-4000-8000-000000000002";
const LEAD_C = "cccccccc-7777-4000-8000-000000000003";
const LEAD_D = "cccccccc-7777-4000-8000-000000000004";
const PROP_1 = "cccccccc-7777-4000-8000-000000000011";
const PROP_2 = "cccccccc-7777-4000-8000-000000000012";
const PROP_B_1 = "cccccccc-7777-4000-8000-000000000013";
const PROP_B_2 = "cccccccc-7777-4000-8000-000000000014";
const PROP_D_1 = "cccccccc-7777-4000-8000-000000000015";
const PROP_D_2 = "cccccccc-7777-4000-8000-000000000016";

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

afterAll(async () => {
  await pool.end();
});

function createLead(id: string, titulo: string): void {
  sql(`
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
      values ('${id}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${titulo}')
      on conflict (id) do nothing;
  `);
}

function cleanProposals(): void {
  sql(
    `delete from public.crm_proposals where id in ` +
      `('${PROP_1}', '${PROP_2}', '${PROP_B_1}', '${PROP_B_2}', '${PROP_D_1}', '${PROP_D_2}');`,
  );
}

beforeAll(() => {
  seedGov();
  cleanProposals();
  createLead(LEAD, "rascunho unico A");
  createLead(LEAD_B, "rascunho unico B");
  createLead(LEAD_C, "rascunho unico C");
  createLead(LEAD_D, "rascunho unico D");
});

describe("one open draft per deal (partial single index)", () => {
  it("second draft for the SAME deal is rejected by the bank (23505)", async () => {
    sql(`
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
        values ('${PROP_1}', '${GOV_ORG}', '${LEAD}', '${GOV_CONTACT_1}', 'Primeiro rascunho', 'rascunho');
    `);

    await expect(
      pool.query(`
        insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
          values ('${PROP_2}', '${GOV_ORG}', '${LEAD}', '${GOV_CONTACT_1}', 'Segundo rascunho', 'rascunho');
      `),
    ).rejects.toMatchObject({
      code: "23505",
      constraint: "crm_proposals_rascunho_unico_por_negocio_uidx",
    });

    sql(`delete from public.crm_proposals where id = '${PROP_1}';`);
  });

  it("DIFFERENT deals can have drafts open at the same time (positive control)", async () => {
    sql(`
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
        values ('${PROP_B_1}', '${GOV_ORG}', '${LEAD_B}', '${GOV_CONTACT_1}', 'Rascunho B', 'rascunho');
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
        values ('${PROP_B_2}', '${GOV_ORG}', '${LEAD_C}', '${GOV_CONTACT_1}', 'Rascunho C', 'rascunho');
    `);
    const total = sql(
      `select count(*) from public.crm_proposals where id in ('${PROP_B_1}', '${PROP_B_2}') and status = 'rascunho';`,
    );
    expect(total).toBe("2");

    sql(`delete from public.crm_proposals where id in ('${PROP_B_1}', '${PROP_B_2}');`);
  });

  it("second draft is ACCEPTED if the first is no longer in draft (index is partial)", async () => {
    sql(`
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
        values ('${PROP_D_1}', '${GOV_ORG}', '${LEAD_D}', '${GOV_CONTACT_1}', 'Primeiro', 'rascunho');
      update public.crm_proposals set status = 'cancelada' where id = '${PROP_D_1}';
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
        values ('${PROP_D_2}', '${GOV_ORG}', '${LEAD_D}', '${GOV_CONTACT_1}', 'Segundo, o primeiro ja foi cancelado', 'rascunho');
    `);
    const status = sql(`select status from public.crm_proposals where id = '${PROP_D_2}';`);
    expect(status).toBe("rascunho");

    sql(`delete from public.crm_proposals where id in ('${PROP_D_1}', '${PROP_D_2}');`);
  });
});
