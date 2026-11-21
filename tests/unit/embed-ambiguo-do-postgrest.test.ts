import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { arquivosDeCodigo } from "./helpers/varrer-codigo";

const RAIZ = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");

/** Quantas FKs de `<origem>` apontam para `<destino>`, lidas do baseline. */
function fksEntre(origem: string, destino: string): string[] {
  const inicio = BASELINE.indexOf(`create table if not exists public.${origem} (`);
  if (inicio < 0) return [];
  const corpo = BASELINE.slice(inicio, BASELINE.indexOf("\n);", inicio));
  const inline = [...corpo.matchAll(new RegExp(`(\\w+) uuid[^,]*references public\\.${destino}\\(`, "g"))];
  const alters = [
    ...BASELINE.matchAll(
      new RegExp(
        `alter table public\\.${origem}[\\s\\S]*?add column if not exists (\\w+) uuid references public\\.${destino}\\(`,
        "g",
      ),
    ),
  ];
  return [...inline, ...alters].map((m) => m[1]!);
}

const SEM_DICA = /extension_artifacts(?:!(?:inner|left))?\s*\(/;

describe("embed de PostgREST para tabela com várias FKs", () => {
  const fks = fksEntre("extension_installations", "extension_artifacts");

  it("controle: o baseline tem MAIS DE UMA FK para o artefato (senão esta catraca é vácuo)", () => {
    expect(fks).toEqual(expect.arrayContaining(["artifact_id", "previous_artifact_id"]));
    expect(fks.length).toBeGreaterThan(1);
  });

  it("⭐ nenhum arquivo embute extension_artifacts sem dizer por qual FK", () => {
    const culpados: string[] = [];
    for (const arquivo of arquivosDeCodigo(["lib", "app", "components", "workers", "hooks"])) {
      const texto = readFileSync(arquivo, "utf8");
      if (!texto.includes("extension_artifacts")) continue;
      for (const [i, linha] of texto.split("\n").entries()) {
        if (SEM_DICA.test(linha)) {
          culpados.push(`${arquivo.replace(RAIZ + "/", "")}:${i + 1}`);
        }
      }
    }
    expect(culpados).toEqual([]);
  });
});
