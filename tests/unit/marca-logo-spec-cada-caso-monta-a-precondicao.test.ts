import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PATH_SPEC = path.join(ROOT, "tests/e2e/branding-logo.spec.ts");

const SPEC = readFileSync(PATH_SPEC, "utf8");

interface Case {
  readonly n: number;
  readonly titulo: string;
  readonly corpo: string;
}

function cases(source: string): Case[] {
  const openings = [...source.matchAll(/^ {2}test[.(]/gm)].map((m) => m.index!);
  const found: Case[] = [];
  for (let i = 0; i < openings.length; i++) {
    const start = openings[i]!;
    const end = openings[i + 1] ?? source.length;
    const block = source.slice(start, end);
    const header = /^ {2}test\("\((\d)\)/.exec(block);
    if (!header) continue;
    found.push({
      n: Number(header[1]),
      titulo: block.split("\n")[0]!.trim(),
      corpo: block,
    });
  }
  return found;
}


const SUBIDA = /subirLogoDaCamada\(|await subir\(/;

const MEASUREMENT_BAR = /barraMostraLogoDe\(|logoDaBarra\(/;

describe("brand-logo.spec.ts: each case sets its own precondition", () => {
  const blocks = cases(SPEC);

  it("reading the source finds the seven cases, and in order", () => {
    expect(
      blocks.map((c) => c.n),
      "a régua deste arquivo é a FONTE da spec: se ela mudou de forma a ponto de os " +
        "casos não serem mais reconhecidos, esta guarda está cega — e uma guarda cega " +
        "passa em tudo",
    ).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("did not return to `mode: \"serial\"`", () => {
    expect(
      SPEC,
      "a spec voltou ao modo serial: ele pula os casos seguintes depois de um estouro, " +
        "e é assim que a reprovação deixa de dizer QUAL caso quebrou",
    ).not.toMatch(/test\.describe\.configure\(\s*\{\s*mode:\s*"serial"/);
  });

  it("every case goes up at least one layer — none waits for the state that another left behind", () => {
    for (const caseValue of blocks) {
      expect(
        SUBIDA.test(caseValue.corpo),
        `${caseValue.titulo}: este caso não sobe camada nenhuma — ele depende do estado que ` +
          `outro caso deixou, que é o defeito da issue #306`,
      ).toBe(true);
    }
  });

  it("the measured bar is the bar that the case mounted (the rise comes before the measurement)", () => {
    for (const caseValue of blocks) {
      const measurement = caseValue.corpo.search(MEASUREMENT_BAR);
      if (measurement === -1) continue;
      const subida = caseValue.corpo.search(SUBIDA);
      expect(
        subida,
        `${caseValue.titulo}: mede o logo da barra sem ter subido nada antes — a barra que ele ` +
          `mediu é a que outro caso pintou`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        subida,
        `${caseValue.titulo}: mede a barra ANTES de subir o próprio logo — a precondição dele ` +
          `volta a ser o que estava lá`,
      ).toBeLessThan(measurement);
    }
  });
});
