import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

describe("deleting the deal does not delete the proposal sent", () => {
  beforeAll(() => seedGov());

  it("submitted proposal survives; lead_id becomes null", () => {
    const leadId = "cccccccc-9999-4000-8000-000000000410";
    const proposalId = "cccccccc-9999-4000-8000-000000000411";
    sql(`
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
        values ('${leadId}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'para apagar (enviada)');
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status, numero, ano, destinatario_nome)
        values ('${proposalId}', '${GOV_ORG}', '${leadId}', '${GOV_CONTACT_1}', 'sobrevive', 'enviada', 999, 2026, 'Fulano de Tal');
      delete from public.crm_leads where id = '${leadId}';
    `);

    const status = sql(`select status from public.crm_proposals where id = '${proposalId}';`);
    const leadNulo = sql(`select lead_id is null from public.crm_proposals where id = '${proposalId}';`);
    expect(status).toBe("enviada");
    expect(leadNulo).toBe("t");

    sql(`delete from public.crm_proposals where id = '${proposalId}';`);
  });

  it("draft becomes canceled when the deal is deleted", () => {
    const leadId = "cccccccc-9999-4000-8000-000000000412";
    const proposalId = "cccccccc-9999-4000-8000-000000000413";
    sql(`
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
        values ('${leadId}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'para apagar (rascunho)');
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status)
        values ('${proposalId}', '${GOV_ORG}', '${leadId}', '${GOV_CONTACT_1}', 'rascunho a cancelar', 'rascunho');
      delete from public.crm_leads where id = '${leadId}';
    `);
    const status = sql(`select status from public.crm_proposals where id = '${proposalId}';`);
    expect(status).toBe("cancelada");

    sql(`delete from public.crm_proposals where id = '${proposalId}';`);
  });

  it("Deleting the contact also does not overturn the proposal sent", () => {
    const contactId = "cccccccc-9999-4000-8000-000000000414";
    const leadId = "cccccccc-9999-4000-8000-000000000415";
    const proposalId = "cccccccc-9999-4000-8000-000000000416";
    sql(`
      insert into public.contacts (id, organization_id, display_name)
        values ('${contactId}', '${GOV_ORG}', 'contato a apagar');
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
        values ('${leadId}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'negocio do contato apagado');
      insert into public.crm_proposals (id, organization_id, lead_id, contact_id, titulo, status, numero, ano, destinatario_nome)
        values ('${proposalId}', '${GOV_ORG}', '${leadId}', '${contactId}', 'sobrevive 2', 'enviada', 998, 2026, 'Ciclano');
      delete from public.contacts where id = '${contactId}';
    `);
    const status = sql(`select status from public.crm_proposals where id = '${proposalId}';`);
    const contactNulo = sql(`select contact_id is null from public.crm_proposals where id = '${proposalId}';`);
    expect(status).toBe("enviada");
    expect(contactNulo).toBe("t");

    sql(`delete from public.crm_proposals where id = '${proposalId}'; delete from public.crm_leads where id = '${leadId}';`);
  });
});
