import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { isFollowupCasRecusado } from "@/lib/atendimento/fronteira";

const ROOT = join(__dirname, "../..");
const BASELINE = readFileSync(join(ROOT, "supabase/baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20260914195200_0245_followup_stale_nao_e_retry.sql"),
  "utf8",
);

describe("followup_stale is not serialization retry", () => {
  it("baseline and migration 0245 raise P0001, never 40001", () => {
    const old = /raise exception 'followup_stale' using errcode='40001'/;
    const newValue = /raise exception 'followup_stale' using errcode='P0001'/;
    expect(BASELINE).not.toMatch(old);
    expect(MIGRATION).not.toMatch(old);
    expect(BASELINE).toMatch(newValue);
    expect(MIGRATION).toMatch(newValue);
  });

  it("the engine treats P0001 and 40001 as the same permanent resource", () => {
    expect(isFollowupCasRecusado({ code: "P0001", message: "followup_stale" })).toBe(true);
    expect(isFollowupCasRecusado({ code: "40001" })).toBe(true);
    expect(isFollowupCasRecusado({ code: "23505" })).toBe(false);
  });
});
