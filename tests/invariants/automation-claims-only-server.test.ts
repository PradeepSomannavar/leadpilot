import { describe, expect, it } from "vitest";

import { countAs, GOV_AGENT_A, sql } from "./gov-helpers";

const TABLE = "public.automation_rule_contact_claims";

describe("automation claims: only the server passes", () => {
  it("RLS on and no policy — without policy, no one in the browser passes", () => {
    expect(
      sql(`select relrowsecurity from pg_class where oid = '${TABLE}'::regclass`),
    ).toBe("t");
    expect(
      sql(
        `select count(*) from pg_policies where schemaname = 'public' and tablename = 'automation_rule_contact_claims'`,
      ),
    ).toBe("0");
  });

  it("anon and authenticated have NO privileges, service_role has", () => {
    expect(
      sql(
        `select bool_and(not has_table_privilege(r, '${TABLE}', 'select'))
         from unnest(array['anon','authenticated']) r`,
      ),
    ).toBe("t");
    expect(
      sql(`select has_table_privilege('service_role', '${TABLE}', 'select')`),
    ).toBe("t");
    expect(
      sql(`select has_table_privilege('service_role', '${TABLE}', 'insert')`),
    ).toBe("t");
  });

  it("authenticated JWT from the org itself is also refused (it's not just cross-tenant)", () => {
    expect(() =>
      countAs(
        GOV_AGENT_A,
        `select count(*) from ${TABLE} where organization_id = 'cccccccc-0000-4000-8000-000000000001';`,
      ),
    ).toThrow();
  });
});
