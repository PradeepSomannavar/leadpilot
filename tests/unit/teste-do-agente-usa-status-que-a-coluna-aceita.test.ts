import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

function statusAcceptedByColumn(): string[] {
  const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
  const row = baseline
    .split("\n")
    .find((l) => l.includes("ai_agent_runs_status_check"));
  expect(row, "o CHECK de ai_agent_runs sumiu do baseline").toBeTruthy();
  return [...(row as string).matchAll(/'([a-z_]+)'::"?text"?/g)].map((m) => m[1]!);
}

function statusWrittenByRoute(): string[] {
  const route = readFileSync(
    join(ROOT, "app", "api", "v1", "ai", "agents", "[id]", "versions", "[vid]", "test", "route.ts"),
    "utf8",
  );
  return [...route.matchAll(/status:\s*"([a-z_]+)"/g)].map((m) => m[1]!);
}

describe("status do run de teste", () => {
  it("the baseline CHECK is readable and not empty", () => {
    const accepted = statusAcceptedByColumn();
    expect(accepted).toContain("running");
    expect(accepted).toContain("completed");
    expect(accepted).toContain("failed");
  });

  it("every status that the route records is accepted by the column", () => {
    const accepted = statusAcceptedByColumn();
    const written = statusWrittenByRoute();

    expect(written.length, "nenhum status literal encontrado na rota").toBeGreaterThan(0);
    for (const s of written) {
      expect(accepted, `a rota grava "${s}", que o CHECK de ai_agent_runs recusa`).toContain(s);
    }
  });

  it("llm_calls vocabulary DOES NOT leak here", () => {

    const written = statusWrittenByRoute();
    expect(written).not.toContain("ok");
    expect(written).not.toContain("erro");
    expect(written).not.toContain("error");
  });
});
