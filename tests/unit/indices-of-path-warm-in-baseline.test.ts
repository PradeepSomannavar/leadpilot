import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "supabase");
const MIGRATION = readFileSync(
  join(ROOT, "migrations", "20261007131321_0585_indices_do_caminho_quente.sql"),
  "utf8",
);
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");

function creationsOfIndex(sql: string): string[] {
  const withoutComment = sql.replace(/--.*$/gm, "");
  return (withoutComment.match(/create index if not exists[^;]*;/gi) ?? []).map((s) =>
    s.replace(/\s+/g, " ").trim(),
  );
}

describe("migration 0585 no baseline", () => {
  const ofMigration = creationsOfIndex(MIGRATION);
  const baseline = new Set(creationsOfIndex(BASELINE));

  it("the migration creates the five indexes", () => {
    expect(ofMigration).toHaveLength(5);
  });

  it.each(ofMigration)("the baseline brings %s", (creation) => {
    expect(baseline.has(creation)).toBe(true);
  });
});
