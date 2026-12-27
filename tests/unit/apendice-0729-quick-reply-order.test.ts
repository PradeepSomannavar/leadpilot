import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const MIGRATION = "supabase/migrations/20261023120003_0729_ordem_da_resposta_rapida.sql";

describe("the baseline appendix mirrors migration 0729 (quick response order)", () => {
  it("control: both files exist and are not empty", () => {
    expect(existsSync(join(ROOT, MIGRATION))).toBe(true);
    const migration = readFileSync(join(ROOT, MIGRATION), "utf8");
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    expect(migration.length).toBeGreaterThan(1000);
    expect(baseline.length).toBeGreaterThan(1000);
  });

  it("⭐ the migration content appears in the baseline, without a single difference", () => {
    const migration = readFileSync(join(ROOT, MIGRATION), "utf8");
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

    if (!baseline.includes(migration)) {
      const rows = migration.split("\n");
      const divergent = rows.findIndex((l) => l.trim().length > 0 && !baseline.includes(l));
      throw new Error(
        divergent === -1
          ? "O baseline não contém a migration inteira, mas toda linha dela existe nele isolada: " +
            "o apêndice provavelmente está fora de ordem ou cortado."
          : `O apêndice do baseline divergiu da migration a partir da linha ${divergent + 1}:\n` +
            `  ${rows[divergent]}\n` +
            "Refaça o apêndice a partir do baseline da main (git checkout origin/main -- " +
            "supabase/baseline.sql) e reaplique o delta. Não edite o baseline à mão.",
      );
    }
    expect(baseline.includes(migration)).toBe(true);
  });

  it("appendix enters ONCE (baseline does not gain the same delta twice)", () => {
    const migration = readFileSync(join(ROOT, MIGRATION), "utf8");
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    const incidents = baseline.split(migration).length - 1;
    expect(incidents).toBe(1);
  });

  it("migration has `-- manifest:` header with non-empty description", () => {
    const migration = readFileSync(join(ROOT, MIGRATION), "utf8");
    const manifest = /^-- manifest:[ \t]*(\S.*)$/m.exec(migration);
    expect(
      manifest,
      "a migration 0729 precisa de uma linha `-- manifest: <o quê e por quê>` no cabeçalho",
    ).not.toBeNull();
    expect(manifest![1]!.trim().length).toBeGreaterThan(0);
  });
});
