import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");


function constraintsAdded(sql: string): string[] {
  return [...sql.matchAll(/add\s+constraint\s+([a-z0-9_]+)/gi)]
    .map((m) => m[1])
    .filter((name): name is string => name !== undefined)
    .map((name) => name.toLowerCase());
}

describe("baseline.sql — one constraint, one block", () => {
  const sql = readFileSync(BASELINE, "utf8");

  it("no constraint is added more than once", () => {
    const count = new Map<string, number>();
    for (const name of constraintsAdded(sql)) {
      count.set(name, (count.get(name) ?? 0) + 1);
    }

    const repeated = [...count.entries()]
      .filter(([, n]) => n > 1)
      .map(([name, n]) => `${name} (${n}×)`);

    expect(
      repeated,
      `Constraint reconstruída em mais de um bloco do baseline.sql: ${repeated.join(", ")}.\n` +
        "Num banco com dados do vocabulário mais novo, os blocos antigos falham ao re-aplicar\n" +
        "(update.sh) e a tabela fica sem constraint entre o drop e o add que funciona.\n" +
        "Deixe UM bloco só, com o vocabulário final, e comente os demais.",
    ).toEqual([]);
  });

  it("the instrument sees repetition when it exists", () => {


    const falseValue =
      "alter table t add constraint c_check check (k in ('a'));\n" +
      "alter table t add constraint c_check check (k in ('a','b'));\n";
    const names = constraintsAdded(falseValue);
    expect(names).toEqual(["c_check", "c_check"]);
  });
});
