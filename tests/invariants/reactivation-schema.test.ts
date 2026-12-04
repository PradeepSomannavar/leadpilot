import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

function violation(columns: string, values: string): string {
  const lead = sql(`select id from public.crm_leads limit 1`).split("\n")[0]!.trim();
  const org = sql(`select organization_id from public.crm_leads where id = '${lead}'`)
    .split("\n")[0]!
    .trim();
  const output = sql(`
    begin;
    insert into public.crm_lead_reactivations (lead_id, organization_id, ${columns})
      values ('${lead}', '${org}', ${values});
    rollback;
  `).toLowerCase();
  const m = /constraint "([a-z_]+)"/.exec(output);
  return m ? m[1]! : "aceitou";
}

describe("0082 · reactivation proposal reaches the clone", () => {
  it("the table exists in the baseline, not just in the migration", () => {
    expect(
      sql(`select count(*) from information_schema.tables
            where table_schema='public' and table_name='crm_lead_reactivations'`),
    ).toBe("1");
  });

  it("there is no proposal WITHOUT A DEADLINE — it is the mandatory block, in the bank", () => {

    expect(
      sql(`select is_nullable from information_schema.columns
            where table_name='crm_lead_reactivations' and column_name='expires_at'`),
    ).toBe("NO");
  });

  it("one VIVA proposal per business — and those that are decided do not block the next one", () => {
    const idx = sql(`select indexdef from pg_indexes
                      where indexname='uq_crm_lead_reactivations_uma_viva'`);
    expect(idx).toContain("UNIQUE");


    expect(idx.toLowerCase()).toContain("where (status = 'pending'");
  });

  it("Linked RLS and tenant policy", () => {
    expect(
      sql(`select relrowsecurity from pg_class where relname='crm_lead_reactivations'`),
    ).toBe("t");
    expect(
      sql(`select count(*) from pg_policies
            where tablename='crm_lead_reactivations'
              and policyname='tenant_isolation_crm_lead_reactivations_all'`),
    ).toBe("1");
  });

  it("OUTSIDE realtime post — no screen signs proposal (#3697)", () => {
    expect(
      sql(`select count(*) from pg_publication_tables
            where pubname='supabase_realtime' and tablename='crm_lead_reactivations'`),
    ).toBe("0");
  });
});
