import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const SCRIPTS = path.join(RAIZ, "scripts");

function slugsQueOArquivoCria(src: string): string[] {
  const constantes = new Map<string, string>();
  for (const m of src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*(?::\s*string\s*)?=\s*"([^"]+)"/g)) {
    constantes.set(m[1]!, m[2]!);
  }

  const achados: string[] = [];
  for (const bloco of src.matchAll(
    /\.from\("organizations"\)\s*\n?\s*\.insert\(\s*\{([\s\S]*?)\}\s*(?:as never\s*)?\)/g,
  )) {
    const corpo = bloco[1]!;
    const slug = /(?:^|[\s{,])slug:\s*("([^"]+)"|[A-Za-z_$][\w$]*)/m.exec(corpo);
    if (!slug) continue;
    const bruto = slug[1]!;
    const valor = slug[2] ?? constantes.get(bruto);
    if (valor) achados.push(valor);
  }
  return achados;
}

describe("os seeds não disputam a mesma organização", () => {
  const arquivos = fs
    .readdirSync(SCRIPTS)
    .filter((f) => f.startsWith("seed") && f.endsWith(".ts"))
    .map((f) => ({ nome: f, src: fs.readFileSync(path.join(SCRIPTS, f), "utf8") }));

  it("a varredura enxerga os inserts que existem — controle positivo", () => {
    const total = arquivos.flatMap((a) => slugsQueOArquivoCria(a.src));
    expect(
      total.length,
      "a varredura não encontrou NENHUM insert em `organizations` — a regex " +
        "deixou de casar o padrão dos seeds, e a ausência de conflito abaixo não vale nada",
    ).toBeGreaterThanOrEqual(3);
  });

  it("nenhum slug de organização é criado por dois seeds", () => {
    const donos = new Map<string, string[]>();
    for (const a of arquivos) {
      for (const slug of slugsQueOArquivoCria(a.src)) {
        donos.set(slug, [...(donos.get(slug) ?? []), a.nome]);
      }
    }

    const disputados = [...donos.entries()]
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
