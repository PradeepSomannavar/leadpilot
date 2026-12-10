import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const MIGRATION = "supabase/migrations/20261013215540_0659_tarefa_vinculada_a_demanda.sql";

describe("the task linked to the demand (#2818) in the schema", () => {
  it("control: migration exists and is not empty", () => {
    expect(existsSync(join(ROOT, MIGRATION))).toBe(true);
    const sql = readFileSync(join(ROOT, MIGRATION), "utf8");
    expect(sql.length).toBeGreaterThan(500);
  });

  it("⭐ the new column is FK for demands with on delete set null", () => {
    const sql = readFileSync(join(ROOT, MIGRATION), "utf8");
    expect(sql).toMatch(/-- manifest: \S/);
    expect(sql).toContain(
      "add column if not exists demanda_id uuid references public.demandas(id) on delete set null",
    );
  });

  it("⭐ Partial index of A demand tasks exists", () => {
    const sql = readFileSync(join(ROOT, MIGRATION), "utf8");
    expect(sql).toContain("create index if not exists crm_tasks_demanda_idx");
    expect(sql).toContain("on public.crm_tasks (demanda_id) where demanda_id is not null");
  });

  it("⭐ the baseline appendix mirrors the migration, without a single difference", () => {
    const migration = readFileSync(join(ROOT, MIGRATION), "utf8");
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

    const body = migration.slice(migration.indexOf("-- ---- a tarefa nasce presa"));
    expect(body.length).toBeGreaterThan(300);
    expect(
      baseline.includes(body),
      "o corpo da migration não aparece inteiro no baseline — o self-host aplica só o baseline e ficaria sem a coluna",
    ).toBe(true);
  });

  it("the migration is registered in the baseline by the appendix mark", () => {
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    expect(baseline).toContain("(migration 0659, #2818)");
  });
});
