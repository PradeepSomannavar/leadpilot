import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { GOV_CONTACT_1, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const LEAD_P_1 = "cccccccc-8888-4000-8000-000000000001";
const LEAD_P_2 = "cccccccc-8888-4000-8000-000000000002";
const LEAD_P_3 = "cccccccc-8888-4000-8000-000000000003";
const PROP_P_1 = "cccccccc-8888-4000-8000-000000000011";
const PROP_P_2 = "cccccccc-8888-4000-8000-000000000012";
const PROP_P_3 = "cccccccc-8888-4000-8000-000000000013";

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

function createProposal(id: string, lead: string, titulo: string): void {
  sql(`
    insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
      values ('${id}', '${GOV_ORG}', '${lead}', '${GOV_CONTACT_1}', '${titulo}', 'rascunho');
  `);
}

function cleanEverything(): void {
  sql(
    `delete from public.crm_proposals where id in ('${PROP_P_1}', '${PROP_P_2}', '${PROP_P_3}');`,
  );
}

beforeAll(() => {
  seedGov();
  cleanEverything();
  createLead(LEAD_P_1, "preco do catalogo P1");
  createLead(LEAD_P_2, "preco do catalogo P2");
  createLead(LEAD_P_3, "preco do catalogo P3");
});

describe("crm_proposal_items.preco_unitario_cents accepts NULL (item without price)", () => {
  it("insert item with preco_unitario_cents null (to be defined)", () => {
    createProposal(PROP_P_1, LEAD_P_1, "Proposal");
    sql(`
      insert into public.crm_proposal_items
        (organization_id, proposal_id, descricao, quantidade, preco_unitario_cents, position)
        values ('${GOV_ORG}', '${PROP_P_1}', 'Item a definir', 1, null, 1000);
    `);
    const price = sql(
      `select preco_unitario_cents is null from public.crm_proposal_items where proposal_id = '${PROP_P_1}';`,
    );
    expect(price).toBe("t");

    sql(`delete from public.crm_proposals where id = '${PROP_P_1}';`);
  });

  it("continues refusing NEGATIVE price (CHECK has not softened, only NOT NULL)", async () => {
    createProposal(PROP_P_2, LEAD_P_2, "Proposal");
    await expect(
      pool.query(`
        insert into public.crm_proposal_items
          (organization_id, proposal_id, descricao, quantidade, preco_unitario_cents, position)
          values ('${GOV_ORG}', '${PROP_P_2}', 'Item negativo', 1, -100, 1000);
      `),
    ).rejects.toMatchObject({
      code: "23514",
      constraint: "crm_proposal_items_preco_nao_negativo",
    });

    sql(`delete from public.crm_proposals where id = '${PROP_P_2}';`);
  });
});

describe("crm_proposals.pricing_status", () => {
  it("'missing' is born by default and refuses value outside the vocabulary", async () => {
    createProposal(PROP_P_3, LEAD_P_3, "Proposal");
    const status = sql(`select pricing_status from public.crm_proposals where id = '${PROP_P_3}';`);
    expect(status).toBe("missing");

    await expect(
      pool.query(
        `update public.crm_proposals set pricing_status = 'inventado' where id = '${PROP_P_3}';`,
      ),
    ).rejects.toMatchObject({ code: "23514" });

    sql(`delete from public.crm_proposals where id = '${PROP_P_3}';`);
  });
});
