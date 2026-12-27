import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "supabase");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");


// sonda-do-baseline: primeira-de-proposito — the dump/appendix boundary IS the first mark; it is the file order this probe measures, not a definition.
const START_OF_APPENDIX = BASELINE.search(/^-- ---- .* \(migration \d+\) ----/m);

function withoutComments(sql: string): string {
  return (
    sql
      .split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join(" ")



      .replace(/\$[a-z_]*\$/gi, "$$$$")
      .replace(/\s+/g, " ")


      .replace(/\s*([(),])\s*/g, "$1")
      .trim()
  );
}

function definitions(text: string): Map<string, { corpo: string; pos: number }> {
  const achadas = new Map<string, { corpo: string; pos: number }>();
  const re = /create or replace function public\.(fn_[a-z_]+)\s*\(/gi;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const opening = /\$([a-z_]*)\$/i.exec(text.slice(m.index, m.index + 600));
    if (!opening) continue;
    const brand = opening[0];
    const end = text.indexOf(brand, m.index + opening.index + brand.length);
    if (end === -1) continue;

    achadas.set(m[1]!.toLowerCase(), {
      corpo: withoutComments(text.slice(m.index, end + brand.length)),
      pos: m.index,
    });
  }
  return achadas;
}

const chain = (() => {
  const acc = new Map<string, { corpo: string; pos: number }>();
  for (const file of readdirSync(join(ROOT, "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    for (const [name, def] of definitions(readFileSync(join(ROOT, "migrations", file), "utf8")))
      acc.set(name, def);
  return acc;
})();
const inBaseline = definitions(BASELINE);

describe("baseline appendix does not diverge from the migration chain", () => {
  it("the probe is alive — the appendix exists and has a handwritten function", () => {


    expect(
      START_OF_APPENDIX,
      "nenhuma marca `-- ---- … (migration N) ----` no baseline",
    ).toBeGreaterThan(0);
    const ofAppendix = [...inBaseline.entries()].filter(([, d]) => d.pos > START_OF_APPENDIX);
    expect(
      ofAppendix.length,
      "nenhuma função no apêndice — o parser mudou de forma?",
    ).toBeGreaterThan(5);
  });

  it("every handwritten function in the appendix has the same body as the last definition in the chain", () => {
    const divergentes: string[] = [];
    for (const [name, def] of inBaseline) {
      if (def.pos <= START_OF_APPENDIX) continue;
      const inChain = chain.get(name);
      if (!inChain) continue;
      if (inChain.corpo !== def.corpo) divergentes.push(name);
    }
    expect(
      divergentes,
      "A última definição na CADEIA difere da do APÊNDICE. Quem aplica as migrations recebe " +
        "um corpo, quem aplica o baseline recebe outro — e nenhum gate vê, porque `test:db` só " +
        "aplica o baseline. Causa típica: uma migration POSTERIOR redefiniu a função com o corpo " +
        "de antes de um conserto (assinatura igual ⇒ `create or replace` sobrescreve). Derive o " +
        "apêndice da migration em vez de reescrevê-lo.\n",
    ).toEqual([]);
  });
});
