import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const SCRIPTS = path.join(ROOT, "scripts");

function slugsThatFileCreates(src: string): string[] {
  const constantes = new Map<string, string>();
  for (const m of src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*(?::\s*string\s*)?=\s*"([^"]+)"/g)) {
    constantes.set(m[1]!, m[2]!);
  }

  const achados: string[] = [];
  for (const block of src.matchAll(
    /\.from\("organizations"\)\s*\n?\s*\.insert\(\s*\{([\s\S]*?)\}\s*(?:as never\s*)?\)/g,
  )) {
    const body = block[1]!;
    const slug = /(?:^|[\s{,])slug:\s*("([^"]+)"|[A-Za-z_$][\w$]*)/m.exec(body);
    if (!slug) continue;
    const bruto = slug[1]!;
    const value = slug[2] ?? constantes.get(bruto);
    if (value) achados.push(value);
  }
  return achados;
}

describe("seeds do not compete for the same organization", () => {
  const files = fs
    .readdirSync(SCRIPTS)
    .filter((f) => f.startsWith("seed") && f.endsWith(".ts"))
    .map((f) => ({ nome: f, src: fs.readFileSync(path.join(SCRIPTS, f), "utf8") }));

  it("the scan sees the inserts that exist — positive control", () => {
    const total = files.flatMap((a) => slugsThatFileCreates(a.src));
    expect(
      total.length,
      "a varredura não encontrou NENHUM insert em `organizations` — a regex " +
        "deixou de casar o padrão dos seeds, e a ausência de conflito abaixo não vale nada",
    ).toBeGreaterThanOrEqual(3);
  });

  it("no organization slug is created by two seeds", () => {
    const owners = new Map<string, string[]>();
    for (const a of files) {
      for (const slug of slugsThatFileCreates(a.src)) {
        owners.set(slug, [...(owners.get(slug) ?? []), a.nome]);
      }
    }

    const disputados = [...owners.entries()]
      .filter(([, arqs]) => new Set(arqs).size > 1)
      .map(([slug, arqs]) => `${slug} ← ${[...new Set(arqs)].join(" + ")}`);

    expect(
      disputados,
      "Dois seeds criam a MESMA organização, e o estado dela passa a depender de " +
        "qual spec rodou primeiro. Foi assim que a org de teste chegou sem " +
        "`onboarded_at` e derrubou a `main`: o layout manda toda organização nesse " +
        "estado para o wizard, e o seletor de organização sai da tela junto. " +
        "Dê um slug próprio ao seed novo, ou importe o que já existe.",
    ).toEqual([]);
  });
});
