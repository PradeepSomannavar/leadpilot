import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const BASELINE = join(RAIZ, "supabase", "baseline.sql");
const MIGRATIONS = join(RAIZ, "supabase", "migrations");

function vocabularioDe(sqlBruto: string, constraint: string): string[] | null {
  const sql = sqlBruto.replace(/--[^\n]*/g, "");
  const abre = new RegExp(
    `add\\s+constraint\\s+${constraint}\\s+check\\s*\\([^)]*?\\bin\\s*\\(`,
    "is",
  );
  const m = abre.exec(sql);
  if (!m) return null;
  const inicio = m.index + m[0].length;
  const fim = sql.indexOf(")", inicio);
  if (fim === -1) return null;
  return [...sql.slice(inicio, fim).matchAll(/'([^']+)'/g)].map((x) => x[1] as string);
}

/** As migrations que reconstroem a constraint, em ordem de aplicação (nome). */
function migrationsQueReconstroem(constraint: string): Array<{ arquivo: string; valores: string[] }> {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ arquivo: f, valores: vocabularioDe(readFileSync(join(MIGRATIONS, f), "utf8"), constraint) }))
    .filter((x): x is { arquivo: string; valores: string[] } => x.valores !== null);
}

const VIGIADAS = ["agent_inbox_items_kind_check"];

describe("migrations × baseline — vocabulário de constraint não encolhe", () => {
  const baseline = readFileSync(BASELINE, "utf8");

  for (const constraint of VIGIADAS) {
    it(`a última migration que reconstrói ${constraint} bate com o baseline`, () => {
      const noBaseline = vocabularioDe(baseline, constraint);
      expect(
        noBaseline,
        `não achei ${constraint} no baseline.sql — o instrumento perdeu o alvo, não é aprovação`,
      ).not.toBeNull();

      const reconstrutoras = migrationsQueReconstroem(constraint);
      expect(
        reconstrutoras.length,
        `nenhuma migration reconstrói ${constraint} — o instrumento perdeu o alvo`,
      ).toBeGreaterThan(0);

      const ultima = reconstrutoras[reconstrutoras.length - 1]!;
      const faltando = (noBaseline ?? []).filter((v) => !ultima.valores.includes(v));
      const sobrando = ultima.valores.filter((v) => !(noBaseline ?? []).includes(v));

      expect(
        { faltando, sobrando },
        `A migration ${ultima.arquivo} deixa ${constraint} diferente do baseline.sql.\n` +
          `Faltando nela: ${faltando.join(", ") || "(nada)"}\n` +
          `Sobrando nela: ${sobrando.join(", ") || "(nada)"}\n` +
          "Quem aplica migrations em ordem (supabase db push) fica com um vocabulário\n" +
          "menor que o do kit, e os INSERTs dos valores perdidos passam a violar a\n" +
          "constraint em silêncio — o aviso simplesmente nunca abre.\n" +
          "Conserto: uma migration NOVA (forward-fix) com a lista completa do baseline.",
      ).toEqual({ faltando: [], sobrando: [] });
    });
  }

  it("o instrumento distingue lista diferente de lista ausente (controle)", () => {
    expect(vocabularioDe("alter table t add constraint c_check check (k in ('a','b'));", "c_check")).toEqual([
      "a",
      "b",
    ]);
    // Constraint que não está no SQL devolve null — nunca `[]`, que se
    // compararia como "vocabulário vazio" e passaria despercebido.
    expect(vocabularioDe("select 1;", "c_check")).toBeNull();
  });
});
