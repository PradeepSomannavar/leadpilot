import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_AGENT_B, GOV_MANAGER, countAs, seedGov, sql, writeCountAs } from "./gov-helpers";

const ORG = "a2547000-0000-4000-8000-000000000001";
const PIPELINE = "a2547000-0000-4000-8000-000000000002";
const STAGE = "a2547000-0000-4000-8000-000000000003";
const LEAD_OF = "a2547000-0000-4000-8000-000000000004";

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'inv-2547-own', 'Inv 2547 Own', 'Inv 2547',
              jsonb_build_object('visibility_mode', 'own'))
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${GOV_AGENT_A}', '${ORG}', 'agent', now()),
             ('${GOV_AGENT_B}', '${ORG}', 'agent', now())
      on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${PIPELINE}', '${ORG}', 'Inv 2547', 'inv-2547')
      on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${STAGE}', '${ORG}', '${PIPELINE}', 'Novo', 'novo', 1000)
      on conflict do nothing;
  `);
});

describe("#2547 — the Attendant creates business in 'Only yours' mode", () => {
  it("without owner, the rule refuses (the issue's original refusal)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, owner_user_id)
           values ('${ORG}', '${PIPELINE}', '${STAGE}', 'Sem dono', null)`,
      ),
    ).toBe(0);
  });

  it("with himself as the owner, the rule is accepted without migration, and he sees the business", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_leads
           (id, organization_id, pipeline_id, stage_id, title, owner_user_id, owner_kind, assigned_at)
           values ('${LEAD_OF}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Criado pelo agent A',
                   '${GOV_AGENT_A}', 'user', now())`,
      ),
    ).toBe(1);
    expect(countAs(GOV_AGENT_A, `select count(*) from public.crm_leads where id = '${LEAD_OF}';`)).toBe(1);
  });

  it("with a colleague from the SAME owner organization, the rule refuses", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, owner_user_id)
           values ('${ORG}', '${PIPELINE}', '${STAGE}', 'Pro colega', '${GOV_AGENT_B}')`,
      ),
    ).toBe(0);
  });

  it("agent A's business does not appear to the colleague or to another organization", () => {

    expect(countAs(GOV_AGENT_B, `select count(*) from public.crm_leads where id = '${LEAD_OF}';`)).toBe(0);

    expect(countAs(GOV_MANAGER, `select count(*) from public.crm_leads where id = '${LEAD_OF}';`)).toBe(0);
  });
});
