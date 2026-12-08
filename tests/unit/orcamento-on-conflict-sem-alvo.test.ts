import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BUDGET_SQL } from "@/lib/agent-engine/edge/llm/orcamento";

describe("the budget on conflict does not depend on index inference", () => {
  it("the budget statement uses the targetless form", () => {
    expect(BUDGET_SQL).toContain("on conflict do nothing");
    expect(
      BUDGET_SQL,
      "a forma com alvo exige que o índice da 0540 exista (42P10 → segue sem teto)",
    ).not.toMatch(/on conflict\s*\(/i);
  });

  it("the `budget_exceeded` insert uses the targetless form", () => {
    const source = readFileSync(
      join(process.cwd(), "lib", "agent-engine", "edge", "llm", "run-model-call.ts"),
      "utf8",
    );
    expect(
      (source.match(/on conflict do nothing/g) ?? []).length,
      "esperava UM insert com a forma sem alvo — a sonda perdeu o alvo",
    ).toBe(1);
    expect(
      source,
      "a forma com alvo exige que o índice da 0540 exista (42P10 → a recusa vira erro de banco)",
    ).not.toMatch(/on conflict\s*\(/i);
  });
});
