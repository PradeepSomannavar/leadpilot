import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

/** Nomes de constraint em cada `add constraint <nome>`, na ordem do arquivo. */
function constraintsAdicionadas(sql: string): string[] {
  return [...sql.matchAll(/add\s+constraint\s+([a-z0-9_]+)/gi)]
    .map((m) => m[1])
    .filter((nome): nome is string => nome !== undefined)
    .map((nome) => nome.toLowerCase());
}

describe("baseline.sql — uma constraint, um bloco", () => {
  const sql = readFileSync(BASELINE, "utf8");

  it("nenhuma constraint é adicionada mais de uma vez", () => {
    const contagem = new Map<string, number>();
    for (const nome of constraintsAdicionadas(sql)) {
      contagem.set(nome, (contagem.get(nome) ?? 0) + 1);
    }

    const repetidas = [...contagem.entries()]
      .filter(([, n]) => n > 1)
      .map(([nome, n]) => `${nome} (${n}×)`);

    expect(
      repetidas,
      `Constraint reconstruída em mais de um bloco do baseline.sql: ${repetidas.join(", ")}.\n` +
        "Num banco com dados do vocabulário mais novo, os blocos antigos falham ao re-aplicar\n" +
        "(update.sh) e a tabela fica sem constraint entre o drop e o add que funciona.\n" +
        "Deixe UM bloco só, com o vocabulário final, e comente os demais.",
    ).toEqual([]);
  });

  it("o instrumento enxerga repetição quando ela existe", () => {
    // Controle negativo: sem isto, um regex quebrado faria o teste acima passar
    // para sempre — verde por não medir nada.
    const falso =
      "alter table t add constraint c_check check (k in ('a'));\n" +
      "alter table t add constraint c_check check (k in ('a','b'));\n";
    const nomes = constraintsAdicionadas(falso);
    expect(nomes).toEqual(["c_check", "c_check"]);
  });
});
