import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const CAMINHO_SPEC = path.join(RAIZ, "tests/e2e/marca-logo.spec.ts");

const SPEC = readFileSync(CAMINHO_SPEC, "utf8");

interface Caso {
  readonly n: number;
  readonly titulo: string;
  readonly corpo: string;
}

function casos(fonte: string): Caso[] {
  const aberturas = [...fonte.matchAll(/^ {2}test[.(]/gm)].map((m) => m.index!);
  const encontrados: Caso[] = [];
  for (let i = 0; i < aberturas.length; i++) {
    const inicio = aberturas[i]!;
    const fim = aberturas[i + 1] ?? fonte.length;
    const bloco = fonte.slice(inicio, fim);
    const cabecalho = /^ {2}test\("\((\d)\)/.exec(bloco);
    if (!cabecalho) continue;
    encontrados.push({
      n: Number(cabecalho[1]),
      titulo: bloco.split("\n")[0]!.trim(),
      corpo: bloco,
    });
  }
  return encontrados;
}

/** A subida de uma camada, inline ou pelo helper da precondição. */
const SUBIDA = /subirLogoDaCamada\(|await subir\(/;
/** A leitura do logo da barra lateral. */
const MEDICAO_DA_BARRA = /barraMostraLogoDe\(|logoDaBarra\(/;

describe("marca-logo.spec.ts: cada caso monta a própria precondição", () => {
  const blocos = casos(SPEC);

  it("a leitura da fonte acha os sete casos, e na ordem", () => {
    expect(
      blocos.map((c) => c.n),
      "a régua deste arquivo é a FONTE da spec: se ela mudou de forma a ponto de os " +
        "casos não serem mais reconhecidos, esta guarda está cega — e uma guarda cega " +
        "passa em tudo",
    ).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("não voltou para `mode: \"serial\"`", () => {
    expect(
      SPEC,
      "a spec voltou ao modo serial: ele pula os casos seguintes depois de um estouro, " +
        "e é assim que a reprovação deixa de dizer QUAL caso quebrou",
    ).not.toMatch(/test\.describe\.configure\(\s*\{\s*mode:\s*"serial"/);
  });

  it("todo caso sobe ao menos uma camada — nenhum espera o estado que outro deixou", () => {
    for (const caso of blocos) {
      expect(
        SUBIDA.test(caso.corpo),
        `${caso.titulo}: este caso não sobe camada nenhuma — ele depende do estado que ` +
          `outro caso deixou, que é o defeito da issue #306`,
      ).toBe(true);
    }
  });

  it("a barra medida é a barra que o caso montou (a subida vem antes da medição)", () => {
    for (const caso of blocos) {
      const medicao = caso.corpo.search(MEDICAO_DA_BARRA);
      if (medicao === -1) continue; // caso que não mede a barra: nada a exigir aqui
      const subida = caso.corpo.search(SUBIDA);
      expect(
        subida,
        `${caso.titulo}: mede o logo da barra sem ter subido nada antes — a barra que ele ` +
          `mediu é a que outro caso pintou`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        subida,
        `${caso.titulo}: mede a barra ANTES de subir o próprio logo — a precondição dele ` +
          `volta a ser o que estava lá`,
      ).toBeLessThan(medicao);
    }
  });
});
