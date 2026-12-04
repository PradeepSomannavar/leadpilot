import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TOOL_CATALOG, deModuloDesligado } from "@/lib/mcp/tools/catalogo";
import { IDS_DO_HARNESS } from "@/lib/mcp/tools/ferramentas-do-harness";
import {
  TETO_TOOLS_POR_AGENTE,
  vagasExigidasPeloPacote,
} from "@/lib/mcp/tools/selecao-por-pacote";

const SPEC_OF_AND_2_AND = join(process.cwd(), "tests/e2e/capacidades-do-agente.spec.ts");

function toolsDoSeedOfSpec(): string[] {
  const text = readFileSync(SPEC_OF_AND_2_AND, "utf8");
  const block = text.match(/const TOOLS_DO_SEED = \[([\s\S]*?)\];/);
  if (!block?.[1]) {
    throw new Error(
      "const TOOLS_DO_SEED não existe mais em tests/e2e/capacidades-do-agente.spec.ts. " +
        "Este teste lê o seed de lá de propósito — atualize os dois juntos.",
    );
  }


  return [...block[1].matchAll(/^\s*"([^"]+)",?\s*$/gm)].map((m) => m[1]!);
}

const CATALOG_OF_SCREEN = TOOL_CATALOG.filter(
  (entry) => !deModuloDesligado(entry.name, []),
).map((entry) => ({
  ...entry,
  marcavel: !IDS_DO_HARNESS.has(entry.name),
}));

const SEED = toolsDoSeedOfSpec();
const IN_ANSWER = CATALOG_OF_SCREEN.filter((c) => c.pacotes.includes("atender")).map(
  (c) => c.name,
);

describe("call Meet with the spec seed exceeds the ceiling by exactly one slot", () => {
  it("read the spec seed (vacuity guard)", () => {

    expect(SEED.length, "o seed da spec foi lido vazio").toBeGreaterThan(0);
    expect(IN_ANSWER.length, "o pacote 'atender' sumiu do catálogo").toBeGreaterThan(0);
  });

  it("each seed tool exists in the catalog", () => {
    const names = new Set(CATALOG_OF_SCREEN.map((c) => c.name));
    for (const tool of SEED) {
      expect(
        names.has(tool),
        `o seed cita "${tool}", que o catálogo não tem — spec e catálogo andaram separados`,
      ).toBe(true);
    }
  });

  it("no seed tool is WITHIN Meet", () => {


    for (const tool of SEED) {
      expect(
        IN_ANSWER.includes(tool),
        `o seed tem "${tool}" DENTRO de "atender": a soma seed+pacote não é mais a união`,
      ).toBe(false);
    }
  });

  it("the overage is 1 — the number the screen shows and e2e charges", () => {
    const required = vagasExigidasPeloPacote(SEED, CATALOG_OF_SCREEN, "atender");
    const excedente = required - TETO_TOOLS_POR_AGENTE;
    expect(
      excedente,
      "a spec da e2e espera /faltam? 1 vaga/. Se virou 2, uma ferramenta nova entrou em " +
        '"atender" (a #1684 fez isso), ou uma do harness voltou a ser marcável: ajuste o ' +
        "seed da spec ou mova a ferramenta de pacote — o e2e de ~20 min agradece. Se virou " +
        "0 ou menos, a recusa sumiu e o caso da spec morreu em verde.",
    ).toBe(1);
  });
});
