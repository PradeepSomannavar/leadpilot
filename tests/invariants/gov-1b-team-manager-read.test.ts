import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  countAs,
  seedGov,
  sql,
} from "./gov-helpers";



const ORG_B = "dddddddd-0000-4000-8000-000000000001";
const ORG_B_MANAGER = "dddddddd-1111-4000-8000-000000000004";
const ORG_B_AGENT = "dddddddd-1111-4000-8000-000000000002";

function seedOrgB(): void {
  sql(`
    insert into auth.users (id, email) values
      ('${ORG_B_MANAGER}', 'gov-b-manager@invariant.test'),
      ('${ORG_B_AGENT}', 'gov-b-agent@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_B}', 'gov-inv-b', 'Gov Invariant Org B', 'Gov Inv B')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ORG_B_MANAGER}', '${ORG_B}', 'manager', now()),
      ('${ORG_B_AGENT}', '${ORG_B}', 'agent', now())
      on conflict do nothing;
  `);
}

beforeAll(() => {
  seedGov();
  seedOrgB();
});

describe("eixo 1 — user_organizations SELECT (G6-06)", () => {
  it("manager reads ALL user_organizations lines from the org itself", () => {

    const total = Number(
      sql(`select count(*) from public.user_organizations where organization_id = '${GOV_ORG}';`),
    );
    expect(total).toBeGreaterThanOrEqual(5);
    const manager = countAs(
      GOV_MANAGER,
      `select count(*) from public.user_organizations where organization_id = '${GOV_ORG}';`,
    );
    expect(manager).toBe(total);
  });

  it("agent continues reading ONLY the line itself (self-read preserved)", () => {
    const agent = countAs(
      GOV_AGENT_A,
      `select count(*) from public.user_organizations where organization_id = '${GOV_ORG}';`,
    );
    expect(agent).toBe(1);
    const foreign = countAs(
      GOV_AGENT_A,
      `select count(*) from public.user_organizations
         where organization_id = '${GOV_ORG}' and user_id <> '${GOV_AGENT_A}';`,
    );
    expect(foreign).toBe(0);
  });

  it("cross-org: manager of org A DOES NOT read lines from org B (0 rows)", () => {
    const crossOrg = countAs(
      GOV_MANAGER,
      `select count(*) from public.user_organizations where organization_id = '${ORG_B}';`,
    );
    expect(crossOrg).toBe(0);

    const orgBManager = countAs(
      ORG_B_MANAGER,
      `select count(*) from public.user_organizations where organization_id = '${ORG_B}';`,
    );
    expect(orgBManager).toBe(2);
  });
});
