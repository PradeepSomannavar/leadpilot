import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PAPEIS_HUMANOS, ROLE_RANK, ROTULO_DO_PAPEL, type Role } from "@/lib/auth/types";

const ROOT = join(__dirname, "..", "..");
const baseline = readFileSync(join(ROOT, "supabase/baseline.sql"), "utf8");

describe("role of the published agent", () => {
  it("sits BETWEEN attendant and manager, in that order", () => {


    expect(ROLE_RANK.agent).toBeLessThan(ROLE_RANK.ai_operator);
    expect(ROLE_RANK.ai_operator).toBeLessThan(ROLE_RANK.manager);
  });

  it("NO person can receive it — not on the human role list", () => {
    expect(PAPEIS_HUMANOS).not.toContain("ai_operator");
  });

  it("the bank also does not accept it as a person (CHECK of user_organizations)", () => {


    const m = baseline.match(/user_organizations_role_check[^\n]*/);
    expect(m, "CHECK de user_organizations não encontrado no baseline").not.toBeNull();
    expect(m![0]).not.toContain("ai_operator");


    for (const human of PAPEIS_HUMANOS) {
      expect(m![0]).toContain(human);
    }
  });

  it("the role function of the bank DOES NOT know you, and that's right", () => {
    const definitions = [
      ...baseline.matchAll(
        /create or replace function\s+"?public"?\.\s*"?fn_role_at_least"?\s*\([\s\S]*?\$\$;/gi,
      ),
    ];
    const fn = definitions.at(-1);
    expect(fn, "fn_role_at_least não encontrada").not.toBeUndefined();
    expect(fn![0]).not.toContain("ai_operator");
  });

  it("there is a label in Portuguese for all paper, including that of the agent", () => {
    for (const role of Object.keys(ROLE_RANK) as Role[]) {
      expect(ROTULO_DO_PAPEL[role]?.trim()).not.toBe("");
      expect(ROTULO_DO_PAPEL[role]).not.toContain("_");
    }
  });

  it("the agent's ephemeral token is born with this role (positive control)", () => {


    const mint = readFileSync(join(ROOT, "lib/ai/runtime/mcp_token.ts"), "utf8");
    expect(mint).toContain('"role:ai_operator"');
    expect(mint).not.toContain('"role:agent"');
  });
});
