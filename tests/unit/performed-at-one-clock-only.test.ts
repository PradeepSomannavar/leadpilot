import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");



const FOLDERS = ["lib", "app", "hooks", "components"];

const BRANDS = ["crm_lead_activities", "emitLeadActivity", "buildLeadActivityRow"];

function filesThatWriteActivity(): string[] {
  const achados = new Set<string>();
  for (const brand of BRANDS) {
    let output = "";
    try {
      output = execFileSync(
        "grep",
        ["-rl", "--include=*.ts", "--include=*.tsx", "--exclude=*.test.ts", "--exclude=*.test.tsx", brand, ...FOLDERS],
        { cwd: ROOT, encoding: "utf8" },
      );
    } catch {
      output = "";
    }
    for (const a of output.split("\n").filter(Boolean)) achados.add(a);
  }
  return [...achados].sort();
}

describe("performed_at comes from ONE clock only (the one from the bank)", () => {
  const files = filesThatWriteActivity();

  it("the scan found writers — empty list is instrument failure", () => {
    expect(
      files.length,
      `a varredura por ${BRANDS.join(" / ")} não achou arquivo nenhum em ` +
        `${FOLDERS.join(", ")}. Isso é ERRO DO INSTRUMENTO — a tabela tem ` +
        "escritores. Ensine a varredura antes de confiar neste teste.",
    ).toBeGreaterThan(0);
  });

  it("none of them define performed_at in writing", () => {
    const infratores: string[] = [];
    for (const rel of files) {
      const source = readFileSync(path.join(ROOT, rel), "utf8");
      const CLOCK_CUSTOMER = /new Date\(|Date\.now\(|toISOString\(|dayjs\(|DateTime\./;
      for (const row of source.split("\n")) {
        const withoutComment = row.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
        if (!/\bperformed_at\s*:/.test(withoutComment)) continue;
        if (!CLOCK_CUSTOMER.test(withoutComment)) continue;
        infratores.push(`${rel}: ${row.trim()}`);
      }
    }
    expect(
      infratores,
      "estes escrevem `performed_at` do lado do CLIENTE. A linha do tempo ordena " +
        "por essa coluna, e o relógio do processo diverge do banco (medido: 2s) — " +
        "eventos próximos saem FORA DE ORDEM, e ordem errada parece ordem certa. " +
        "Omita a coluna: o default `now()` do banco é o relógio de todos os " +
        `outros escritores.\n  ${infratores.join("\n  ")}`,
    ).toEqual([]);
  });
});
