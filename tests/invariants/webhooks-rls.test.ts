import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_PIPELINE,
  GOV_STAGE,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";


const WH_ORG_B = "ffffffff-0000-4000-8000-000000000002";
const WH_MANAGER_B = "ffffffff-1111-4000-8000-000000000002";
const WH_SOURCE = "ffffffff-5555-4000-8000-000000000001";
const WH_SOURCE_AGENT_PROBE = "ffffffff-5555-4000-8000-000000000002";
const WH_RULE = "ffffffff-5555-4000-8000-000000000003";
const WH_RUN = "ffffffff-5555-4000-8000-000000000004";

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email)
      values ('${WH_MANAGER_B}', 'gov-manager-org-b@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${WH_ORG_B}', 'gov-inv-webhooks-b', 'Gov Invariant Webhooks Org B', 'Gov Inv Webhooks B')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${WH_MANAGER_B}', '${WH_ORG_B}', 'manager', now())
      on conflict do nothing;
  `);
});

describe("webhook_sources + automation_rules + automation_rule_runs — RLS (migration 0038)", () => {
  it("manager A creates webhook_source and automation_rule in org A", () => {
    const insertedSource = writeCountAs(
      GOV_MANAGER,
      `insert into public.webhook_sources
         (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
       values
         ('${WH_SOURCE}', '${GOV_ORG}', 'Landing page', 'wh-tok-${WH_SOURCE}', '${GOV_PIPELINE}', '${GOV_STAGE}')`,
    );
    expect(insertedSource).toBe(1);

    const insertedRule = writeCountAs(
      GOV_MANAGER,
      `insert into public.automation_rules
         (id, organization_id, name, trigger_event)
       values
         ('${WH_RULE}', '${GOV_ORG}', 'Notifica novo lead', 'lead.created')`,
    );
    expect(insertedRule).toBe(1);
  });

  it("manager B (org B) DOES NOT see webhook_source/automation_rule from org A", () => {
    expect(
      countAs(
        WH_MANAGER_B,
        `select count(*) from public.webhook_sources where id = '${WH_SOURCE}';`,
      ),
    ).toBe(0);
    expect(
      countAs(WH_MANAGER_B, `select count(*) from public.automation_rules where id = '${WH_RULE}';`),
    ).toBe(0);
  });

  it("agent A CANNOT INSERT into webhook_sources (write is manager+)", () => {
    const inserted = writeCountAs(
      GOV_AGENT_A,
      `insert into public.webhook_sources
         (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
       values
         ('${WH_SOURCE_AGENT_PROBE}', '${GOV_ORG}', 'Probe agent', 'wh-tok-${WH_SOURCE_AGENT_PROBE}', '${GOV_PIPELINE}', '${GOV_STAGE}')`,
    );
    expect(inserted).toBe(0);
  });

  it("manager A reads its own lines (1 each)", () => {
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.webhook_sources where id = '${WH_SOURCE}';`),
    ).toBe(1);
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.automation_rules where id = '${WH_RULE}';`),
    ).toBe(1);
  });

  it("service_role inserts automation_rule_runs into org A; manager B doesn't see it, manager A sees it", () => {
    sql(`
      insert into public.automation_rule_runs (id, organization_id, rule_id, status)
        values ('${WH_RUN}', '${GOV_ORG}', '${WH_RULE}', 'success');
    `);

    expect(
      countAs(WH_MANAGER_B, `select count(*) from public.automation_rule_runs where id = '${WH_RUN}';`),
    ).toBe(0);
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.automation_rule_runs where id = '${WH_RUN}';`),
    ).toBe(1);
  });

  it("manager A CANNOT INSERT directly into automation_rule_runs (select-only for authenticated)", () => {
    const inserted = writeCountAs(
      GOV_MANAGER,
      `insert into public.automation_rule_runs (organization_id, rule_id, status)
       values ('${GOV_ORG}', '${WH_RULE}', 'success')`,
    );
    expect(inserted).toBe(0);
  });
});
