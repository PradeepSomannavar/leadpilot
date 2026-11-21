import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { isFollowupCasRecusado } from "@/lib/atendimento/fronteira";

const RAIZ = join(__dirname, "../..");
const BASELINE = readFileSync(join(RAIZ, "supabase/baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(RAIZ, "supabase/migrations/20260914195200_0245_followup_stale_nao_e_retry.sql"),
  "utf8",
);

describe("followup_stale não é retry de serialização", () => {
  it("baseline e migration 0245 levantam P0001, nunca 40001", () => {
    const velho = /raise exception 'followup_stale' using errcode='40001'/;
    const novo = /raise exception 'followup_stale' using errcode='P0001'/;
    expect(BASELINE).not.toMatch(velho);
    expect(MIGRATION).not.toMatch(velho);
    expect(BASELINE).toMatch(novo);
    expect(MIGRATION).toMatch(novo);
  });

  it("o motor trata P0001 e 40001 como o mesmo recuso permanente", () => {
    expect(isFollowupCasRecusado({ code: "P0001", message: "followup_stale" })).toBe(true);
    expect(isFollowupCasRecusado({ code: "40001" })).toBe(true);
    expect(isFollowupCasRecusado({ code: "23505" })).toBe(false);
  });
});
