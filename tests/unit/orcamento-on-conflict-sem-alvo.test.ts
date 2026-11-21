import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { SQL_ORCAMENTO } from "@/lib/agent-engine/edge/llm/orcamento";

describe("o on conflict do orçamento não depende de inferência de índice", () => {
  it("o statement do orçamento usa a forma sem alvo", () => {
    expect(SQL_ORCAMENTO).toContain("on conflict do nothing");
    expect(
      SQL_ORCAMENTO,
      "a forma com alvo exige que o índice da 0540 exista (42P10 → segue sem teto)",
    ).not.toMatch(/on conflict\s*\(/i);
  });

  it("o insert do `budget_exceeded` usa a forma sem alvo", () => {
    const fonte = readFileSync(
      join(process.cwd(), "lib", "agent-engine", "edge", "llm", "run-model-call.ts"),
      "utf8",
    );
    expect(
      (fonte.match(/on conflict do nothing/g) ?? []).length,
      "esperava UM insert com a forma sem alvo — a sonda perdeu o alvo",
    ).toBe(1);
    expect(
      fonte,
      "a forma com alvo exige que o índice da 0540 exista (42P10 → a recusa vira erro de banco)",
    ).not.toMatch(/on conflict\s*\(/i);
  });
});
