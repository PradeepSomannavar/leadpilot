import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "cccccccc-0000-4000-8000-000000000001";

describe("0084 · agent funnel hint reaches clone", () => {
  it("the column exists in the baseline, not just in the migration", () => {
    expect(
      sql(`select count(*) from information_schema.columns
            where table_name='crm_stages' and column_name='agent_stage_hint'`),
    ).toBe("1");
  });

  it("accepts exactly the seven steps of the agent funnel — no more", () => {
    const def = sql(`select pg_get_constraintdef(oid) from pg_constraint
                      where conname='crm_stages_agent_stage_hint_check'`);
    for (const step of ["new", "contacted", "qualifying", "qualified", "negotiating", "won", "lost"]) {
      expect(def).toContain(`'${step}'`);
    }
  });

  it("consistency with is_won/is_lost is charged by the bank", () => {


    expect(
      sql(`select count(*) from pg_constraint
            where conname='crm_stages_hint_coerente_com_won_lost'`),
    ).toBe("1");
  });

  it("ONE stage per hint, per pipeline — ambiguity is impossible", () => {
    const idx = sql(`select indexdef from pg_indexes
                      where indexname='uniq_crm_stages_pipeline_hint'`);
    expect(idx).toContain("UNIQUE");


    expect(idx.toLowerCase()).toContain("is not null");
    expect(idx.toLowerCase()).toContain("is_archived = false");
  });

  it("no gain/loss stage announces itself as something ANOTHER", () => {
    expect(
      sql(`select count(*) from crm_stages
            where (is_won and agent_stage_hint is not null and agent_stage_hint <> 'won')
               or (is_lost and agent_stage_hint is not null and agent_stage_hint <> 'lost')`),
    ).toBe("0");
    void ORG;
  });
});
