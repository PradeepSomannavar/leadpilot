import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

describe("0078 · risk status reaches the clone", () => {
  it("the table exists in the baseline, not just in the migration", () => {
    const n = sql(
      `select count(*) from information_schema.tables
        where table_schema = 'public' and table_name = 'crm_lead_risk_states'`,
    );
    expect(n).toBe("1");
  });

  it("the three coherence locks are there, by name", () => {
    const names = sql(
      `select conname from pg_constraint
        where conrelid = 'public.crm_lead_risk_states'::regclass and contype = 'c'`,
    ).split("\n");


    expect(names).toContain("crm_lead_risk_states_bucket_check");
    expect(names).toContain("crm_lead_risk_states_since_no_passado");
    expect(names).toContain("crm_lead_risk_states_cold_hours_positivo");
  });

  it("RLS connected and tenant policy exists", () => {
    expect(
      sql(`select relrowsecurity from pg_class where relname = 'crm_lead_risk_states'`),
    ).toBe("t");
    expect(
      sql(`select count(*) from pg_policies
            where tablename = 'crm_lead_risk_states'
              and policyname = 'tenant_isolation_crm_lead_risk_states_all'`),
    ).toBe("1");
  });

  it("OUTSIDE realtime publishing — no consumer, no decoding fee (#3697)", () => {
    const published = sql(
      `select tablename from pg_publication_tables
        where pubname = 'supabase_realtime'
          and tablename in ('crm_lead_risk_states', 'crm_lead_scores')`,
    ).split("\n").filter(Boolean);
    expect(published).not.toContain("crm_lead_risk_states");
    expect(published).not.toContain("crm_lead_scores");
  });

  it("the index that radar uses to list by org exists", () => {
    expect(
      sql(`select count(*) from pg_indexes
            where tablename = 'crm_lead_risk_states'
              and indexname = 'idx_crm_lead_risk_states_org_bucket'`),
    ).toBe("1");
  });
});
