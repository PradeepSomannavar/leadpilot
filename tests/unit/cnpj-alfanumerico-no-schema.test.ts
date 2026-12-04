import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { RAIZ_DO_REPO } from "./helpers/varrer-codigo";


function checksDoCnpjNormalizado(file: string): string[] {
  const sql = readFileSync(path.join(RAIZ_DO_REPO, file), "utf8");
  const achados: string[] = [];
  const re = /check\s*\(([^;]*?normalized_cnpj[^;]*?)\)\s*[,;]/g;
  for (const m of sql.matchAll(re)) achados.push(m[1]!);
  return achados;
}

describe("the scheme accepts the alphanumeric CNPJ of the Revenue (#3495)", () => {
  it("the baseline does not store 14 DIGIT CHECK in normalized_cnpj", () => {
    const checks = checksDoCnpjNormalizado("supabase/baseline.sql");
    expect(checks.length).toBeGreaterThan(0);
    expect(
      checks.filter((check) => !/\[0-9A-Z\]/.test(check)),
      "check que só admite dígito recusa o CNPJ alfanumérico que a rota aceita",
    ).toEqual([]);
  });

  it("the migration of the new ruler comes AFTER the 0448 that created the column", () => {
    const culpada = "20260928132000_0448_empresas_pessoas_importacao.sql";
    const migration = readdirSync(path.join(RAIZ_DO_REPO, "supabase", "migrations")).find((n) =>
      /^[0-9]{14}_9056_[a-z0-9_]+\.sql$/.test(n),
    );
    expect(migration).toBeTruthy();
    expect(migration! > culpada).toBe(true);
  });

  it("CHECK supports 12 alphanumeric positions + 2 digits, in capital letters", () => {
    const baseline = checksDoCnpjNormalizado("supabase/baseline.sql");
    expect(baseline.length).toBeGreaterThan(0);
    expect(baseline.join("\n")).toContain("[0-9A-Z]{14}");
  });

  it("the migration that changes the ruler exists and is reappliable (drop before the add)", () => {
    const file = readdirSync(path.join(RAIZ_DO_REPO, "supabase", "migrations")).find((n) =>
      /^[0-9]{14}_9056_[a-z0-9_]+\.sql$/.test(n),
    );
    expect(file, "migration 9056 do CNPJ alfanumérico não encontrada").toBeTruthy();
    const sql = readFileSync(path.join(RAIZ_DO_REPO, "supabase", "migrations", file!), "utf8");
    expect(sql).toMatch(/drop constraint if exists companies_normalized_cnpj_digits/);
    expect(sql).toMatch(/add constraint companies_normalized_cnpj_digits/);
    expect(sql).toMatch(/\[0-9A-Z\]\{14\}/);
    expect(sql.split("\n")[0]).toMatch(/^-- manifest: .{20,}/);
  });
});
