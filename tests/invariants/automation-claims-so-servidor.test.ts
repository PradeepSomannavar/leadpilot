import { describe, expect, it } from "vitest";

import { countAs, GOV_AGENT_A, sql } from "./gov-helpers";

const TABELA = "public.automation_rule_contact_claims";

describe("claims da automação: só o servidor passa", () => {
  it("RLS ligada e nenhuma policy — sem policy, ninguém do navegador passa", () => {
    expect(
      sql(`select relrowsecurity from pg_class where oid = '${TABELA}'::regclass`),
    ).toBe("t");
    expect(
      sql(
        `select count(*) from pg_policies where schemaname = 'public' and tablename = 'automation_rule_contact_claims'`,
      ),
    ).toBe("0");
  });

  it("anon e authenticated ficam SEM privilégio, service_role fica com", () => {
    expect(
      sql(
        `select bool_and(not has_table_privilege(r, '${TABELA}', 'select'))
         from unnest(array['anon','authenticated']) r`,
      ),
    ).toBe("t");
    expect(
      sql(`select has_table_privilege('service_role', '${TABELA}', 'select')`),
    ).toBe("t");
    expect(
      sql(`select has_table_privilege('service_role', '${TABELA}', 'insert')`),
    ).toBe("t");
  });

  it("authenticated JWT da própria org também é recusado (não é só cross-tenant)", () => {
    expect(() =>
      countAs(
        GOV_AGENT_A,
        `select count(*) from ${TABELA} where organization_id = 'cccccccc-0000-4000-8000-000000000001';`,
      ),
    ).toThrow();
  });
});
