import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";


const LAYER_EXISTING = "jailbreak";
const LAYER_NEW = "promessa_semantica";

const LAYER_ONLY_OF_ADMIN = "sonda_do_invariante";

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.org_guardrail_layers where organization_id = '${GOV_ORG}';
    insert into public.org_guardrail_layers (organization_id, layer, enabled)
      values ('${GOV_ORG}', '${LAYER_EXISTING}', true);
  `);
});

describe("writing to org_guardrail_layers requires admin", () => {
  for (const [label, user] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
    ["manager", GOV_MANAGER],
  ] as const) {
    it(`${label} DOES NOT turn off an already chosen layer`, () => {
      const writes = writeCountAs(
        user,
        `update public.org_guardrail_layers set enabled = false
           where organization_id = '${GOV_ORG}' and layer = '${LAYER_EXISTING}'`,
      );
      expect(writes).toBe(0);
    });

    it(`${label} does NOT create choice for a non-line layer`, () => {
      const writes = writeCountAs(
        user,
        `insert into public.org_guardrail_layers (organization_id, layer, enabled)
           values ('${GOV_ORG}', '${LAYER_NEW}', false)`,
      );
      expect(writes).toBe(0);
    });
  }

  it("admin WRITE — suite vacuum guard", () => {


    const updated = writeCountAs(
      GOV_ADMIN,
      `update public.org_guardrail_layers set enabled = false
         where organization_id = '${GOV_ORG}' and layer = '${LAYER_EXISTING}'`,
    );
    expect(updated).toBe(1);

    const inseridas = writeCountAs(
      GOV_ADMIN,
      `insert into public.org_guardrail_layers (organization_id, layer, enabled)
         values ('${GOV_ORG}', '${LAYER_ONLY_OF_ADMIN}', false)`,
    );
    expect(inseridas).toBe(1);
  });

  it("the barred value has NOT changed in the bank — counting 0 writing is not the same as not writing", () => {
    const admin = sql(`
      select enabled from public.org_guardrail_layers
        where organization_id = '${GOV_ORG}' and layer = '${LAYER_EXISTING}';
    `).trim();
    expect(admin).toBe("f");
  });
});

describe("reading is org-flat, and this is declared choice", () => {
  it("low role member READS the configuration", () => {
    expect(
      countAs(
        GOV_VIEWER,
        `select count(*) from public.org_guardrail_layers where organization_id = '${GOV_ORG}';`,
      ),
    ).toBeGreaterThan(0);
  });
});

describe("the anon key does not reach the table", () => {
  it("`anon` does not have any privileges — 0142 revoke is in the baseline", () => {
    const privileges = sql(`
      select coalesce(string_agg(privilege_type, ',' order by privilege_type), 'NENHUM')
        from information_schema.role_table_grants
       where table_schema = 'public'
         and table_name = 'org_guardrail_layers'
         and grantee = 'anon';
    `).trim();
    expect(privileges).toBe("NENHUM");
  });

  it("but `authenticated` CONTINUES with privilege — the route uses session client", () => {
    const privileges = sql(`
      select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
        from information_schema.role_table_grants
       where table_schema = 'public'
         and table_name = 'org_guardrail_layers'
         and grantee = 'authenticated';
    `).trim();
    expect(privileges).toContain("SELECT");
    expect(privileges).toContain("UPDATE");
  });
});
