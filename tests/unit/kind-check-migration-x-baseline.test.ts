import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const BASELINE = join(ROOT, "supabase", "baseline.sql");
const MIGRATIONS = join(ROOT, "supabase", "migrations");

function vocabularyOf(sqlBruto: string, constraint: string): string[] | null {
  const sql = sqlBruto.replace(/--[^\n]*/g, "");
  const opens = new RegExp(
    `add\\s+constraint\\s+${constraint}\\s+check\\s*\\([^)]*?\\bin\\s*\\(`,
    "is",
  );
  const m = opens.exec(sql);
  if (!m) return null;
  const start = m.index + m[0].length;
  const end = sql.indexOf(")", start);
  if (end === -1) return null;
  return [...sql.slice(start, end).matchAll(/'([^']+)'/g)].map((x) => x[1] as string);
}


function migrationsThatReconstroem(constraint: string): Array<{ arquivo: string; valores: string[] }> {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ arquivo: f, valores: vocabularyOf(readFileSync(join(MIGRATIONS, f), "utf8"), constraint) }))
    .filter((x): x is { arquivo: string; valores: string[] } => x.valores !== null);
}

const VIGIADAS = ["agent_inbox_items_kind_check"];

describe("migrations × baseline — constraint vocabulary does not shrink", () => {
  const baseline = readFileSync(BASELINE, "utf8");

  for (const constraint of VIGIADAS) {
    it(`the last migration that rebuilds ${constraint} matches the baseline`, () => {
      const inBaseline = vocabularyOf(baseline, constraint);
      expect(
        inBaseline,
        `não achei ${constraint} no baseline.sql — o instrumento perdeu o alvo, não é aprovação`,
      ).not.toBeNull();

      const reconstrutoras = migrationsThatReconstroem(constraint);
      expect(
        reconstrutoras.length,
        `nenhuma migration reconstrói ${constraint} — o instrumento perdeu o alvo`,
      ).toBeGreaterThan(0);

      const last = reconstrutoras[reconstrutoras.length - 1]!;
      const missing = (inBaseline ?? []).filter((v) => !last.valores.includes(v));
      const sobrando = last.valores.filter((v) => !(inBaseline ?? []).includes(v));

      expect(
        { faltando: missing, sobrando },
        `A migration ${last.arquivo} deixa ${constraint} diferente do baseline.sql.\n` +
          `Faltando nela: ${missing.join(", ") || "(nada)"}\n` +
          `Sobrando nela: ${sobrando.join(", ") || "(nada)"}\n` +
          "Quem aplica migrations em ordem (supabase db push) fica com um vocabulário\n" +
          "menor que o do kit, e os INSERTs dos valores perdidos passam a violar a\n" +
          "constraint em silêncio — o aviso simplesmente nunca abre.\n" +
          "Conserto: uma migration NOVA (forward-fix) com a lista completa do baseline.",
      ).toEqual({ faltando: [], sobrando: [] });
    });
  }

  it("the instrument distinguishes a different list from a missing list (control)", () => {
    expect(vocabularyOf("alter table t add constraint c_check check (k in ('a','b'));", "c_check")).toEqual([
      "a",
      "b",
    ]);


    expect(vocabularyOf("select 1;", "c_check")).toBeNull();
  });
});
