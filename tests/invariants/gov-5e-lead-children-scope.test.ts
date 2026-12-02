import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_MANAGER,
  GOV_ORG,
  GOV_PIPELINE,
  GOV_STAGE,
  countAs,
  seedGov,
  sql,
} from "./gov-helpers";

const LEAD = "a5e01111-0000-4000-8000-000000000001";
const LEAD_B = "a5e01111-0000-4000-8000-000000000002";
const ACT = "a5e02222-0000-4000-8000-000000000001";
const ACT_B = "a5e02222-0000-4000-8000-000000000002";
const LINK = "a5e03333-0000-4000-8000-000000000001";
const LINK_B = "a5e03333-0000-4000-8000-000000000002";

const TARGET = "a5e04444-0000-4000-8000-000000000001";

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id)
      values
        ('${LEAD}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead do agent A (5e)', '${GOV_AGENT_A}'),
        ('${LEAD_B}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead do agent B (5e)', '${GOV_AGENT_B}')
      on conflict (id) do nothing;

    insert into public.crm_lead_activities (id, organization_id, lead_id, source_module, type, payload)
      values
        ('${ACT}', '${GOV_ORG}', '${LEAD}', 'invariant', 'note', '{"note":"sintetico A"}'::jsonb),
        ('${ACT_B}', '${GOV_ORG}', '${LEAD_B}', 'invariant', 'note', '{"note":"sintetico B"}'::jsonb)
      on conflict (id) do nothing;

    insert into public.crm_lead_links (id, organization_id, lead_id, target_kind, target_id, link_kind)
      values
        ('${LINK}', '${GOV_ORG}', '${LEAD}', 'external', '${TARGET}', 'reference'),
        ('${LINK_B}', '${GOV_ORG}', '${LEAD_B}', 'external', '${TARGET}', 'reference')
      on conflict (id) do nothing;
  `);
});

describe("axis 5 / INB-10 — timeline scope/lead links (G6-00)", () => {

  it("agent A DOES NOT read another agent's lead activity (INB-10 = 0 rows)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_lead_activities where id = '${ACT_B}';`),
    ).toBe(0);
  });

  it("agent A does NOT read another agent's lead link (INB-10 = 0 rows)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_lead_links where id = '${LINK_B}';`),
    ).toBe(0);
  });


  it("agent A reads the activity of OWN lead (positive control = 1)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_lead_activities where id = '${ACT}';`),
    ).toBe(1);
  });

  it("agent A reads the link from OWN lead (positive control = 1)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_lead_links where id = '${LINK}';`),
    ).toBe(1);
  });


  it("manager reads ALL org activities (org-wide = 2)", () => {
    expect(
      countAs(
        GOV_MANAGER,
        `select count(*) from public.crm_lead_activities where id in ('${ACT}', '${ACT_B}');`,
      ),
    ).toBe(2);
  });

  it("manager reads ALL org links (org-wide = 2)", () => {
    expect(
      countAs(
        GOV_MANAGER,
        `select count(*) from public.crm_lead_links where id in ('${LINK}', '${LINK_B}');`,
      ),
    ).toBe(2);
  });


  it("service role INSERT activity from any lead (worker/IA/automatic timeline does not break)", () => {

    const out = sql(`
      set role service_role;
      with w as (
        insert into public.crm_lead_activities (organization_id, lead_id, source_module, type)
          values ('${GOV_ORG}', '${LEAD_B}', 'invariant', 'system') returning 1
      ) select count(*) from w;
    `);
    expect(out.trim().split("\n").pop()).toBe("1");
  });

  it("agent A INSERTS manual activity into OWN lead (lead panel does not break)", () => {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GOV_AGENT_A}"}', false);
      with w as (
        insert into public.crm_lead_activities (organization_id, lead_id, source_module, type)
          values ('${GOV_ORG}', '${LEAD}', 'invariant', 'note') returning 1
      ) select count(*) from w;
    `);
    expect(out.trim().split("\n").pop()).toBe("1");
  });
});
