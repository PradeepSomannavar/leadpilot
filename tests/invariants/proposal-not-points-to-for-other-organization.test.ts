import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_LEAD, GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";

const ORG_NEIGHBOR = "cccccccc-9999-4000-8000-000000000398";
const CONTACT_NEIGHBOR = "cccccccc-9999-4000-8000-000000000399";

function insert(org: string, lead: string, contact: string): string {


  return sql(`
    with p as (
      insert into public.crm_proposals (organization_id, lead_id, contact_id, titulo)
        values ('${org}', '${lead}', '${contact}', 'invariante 0398')
        returning id
    )
    select id from p;
  `);
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_NEIGHBOR}', 'gov-inv-0398', 'Gov 0398', 'Gov 0398')
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT_NEIGHBOR}', '${ORG_NEIGHBOR}', 'Vizinho 0398')
      on conflict do nothing;
    delete from public.crm_proposals where titulo = 'invariante 0398';
  `);
});

describe("the proposal does not cross the organization", () => {
  it("positive control: business and contact from the organization itself record", () => {
    const id = lastLine(insert(GOV_ORG, GOV_LEAD, GOV_CONTACT_1));
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    sql(`delete from public.crm_proposals where id = '${id}';`);
  });

  it("business from another organization: declined", () => {
    expect(() => insert(ORG_NEIGHBOR, GOV_LEAD, CONTACT_NEIGHBOR)).toThrow(/crm_proposal_lead_org_mismatch/);
  });

  it("contact from another organization: declined", () => {
    expect(() => insert(GOV_ORG, GOV_LEAD, CONTACT_NEIGHBOR)).toThrow(/crm_proposal_contact_org_mismatch/);
  });

  it("UPDATE that exchanges the business for one from another organization: refused", () => {
    const id = lastLine(insert(GOV_ORG, GOV_LEAD, GOV_CONTACT_1));
    try {
      expect(() =>
        sql(`update public.crm_proposals set organization_id = '${ORG_NEIGHBOR}' where id = '${id}';`),
      ).toThrow(/crm_proposal_lead_org_mismatch/);
    } finally {
      sql(`delete from public.crm_proposals where id = '${id}';`);
    }
  });
});
