import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { GOV_CONTACT_1, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const LEAD = "cccccccc-7777-4000-8000-000000000021";
const LEAD_B = "cccccccc-7777-4000-8000-000000000022";
const PROP_V_1 = "cccccccc-7777-4000-8000-000000000031";
const PROP_V_2 = "cccccccc-7777-4000-8000-000000000032";
const PROP_COLIDE = "cccccccc-7777-4000-8000-000000000033";
const PROP_NEW_V_1 = "cccccccc-7777-4000-8000-000000000034";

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
      `('${PROP_V_1}', '${PROP_V_2}', '${PROP_COLIDE}', '${PROP_NEW_V_1}');`,
  );
}

beforeAll(() => {
  seedGov();
  cleanProposals();
  createLead(LEAD, "numeracao por versao A");
  createLead(LEAD_B, "numeracao por versao B");
});

describe("numbering accepts versions of the same chain (organization_id index, year, number, version)", () => {
  it("v1 sent and v2 draft of the SAME chain coexist with the same number/year (D4 — positive control)", async () => {
    sql(`
      insert into public.crm_proposals
          (id, organization_id, lead_id, contact_id, titulo, status, numero, ano, versao)
        values ('${PROP_V_1}', '${GOV_ORG}', '${LEAD}', '${GOV_CONTACT_1}', 'v1 enviada', 'enviada', 42, 2026, 1);
      insert into public.crm_proposals
          (id, organization_id, lead_id, contact_id, titulo, status, numero, ano, versao, substitui_id)
        values ('${PROP_V_2}', '${GOV_ORG}', '${LEAD}', '${GOV_CONTACT_1}', 'v2 rascunho', 'rascunho', 42, 2026, 2, '${PROP_V_1}');
    `);
    const total = sql(
      `select count(*) from public.crm_proposals where id in ('${PROP_V_1}', '${PROP_V_2}') and numero = 42 and ano = 2026;`,
    );
    expect(total).toBe("2");
  });

  it("two lines with the SAME version, same number/year, none replaced: 23505 (v2 cannot duplicate within the chain itself)", async () => {
    await expect(
      pool.query(`
        insert into public.crm_proposals
            (id, organization_id, lead_id, contact_id, titulo, status, numero, ano, versao)
          values ('${PROP_COLIDE}', '${GOV_ORG}', '${LEAD}', '${GOV_CONTACT_1}', 'v2 duplicada', 'enviada', 42, 2026, 2);
      `),
    ).rejects.toMatchObject({
      code: "23505",
      constraint: "crm_proposals_numero_ano_versao_org_uidx",
    });
  });

  it("v1 becomes replaced: the number becomes free again for a NEW chain (index is partial)", async () => {
    sql(`update public.crm_proposals set status = 'substituida' where id = '${PROP_V_1}';`);
    sql(`delete from public.crm_proposals where id = '${PROP_V_2}';`);

    sql(`
      insert into public.crm_proposals
          (id, organization_id, lead_id, contact_id, titulo, status, numero, ano, versao)
        values ('${PROP_NEW_V_1}', '${GOV_ORG}', '${LEAD_B}', '${GOV_CONTACT_1}', 'nova cadeia, mesmo numero', 'enviada', 42, 2026, 1);
    `);
    const status = sql(`select status from public.crm_proposals where id = '${PROP_NEW_V_1}';`);
    expect(status).toBe("enviada");
  });
});
