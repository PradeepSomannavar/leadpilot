import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const MAPA = "docs/testing/user-journey-map.md";

const COLISOES_CONGELADAS: Record<string, string> = {
  J8:
    "anterior a este gate (2026-08-28): 'O cliente não morre por falta de resposta' e " +
    "'Passar o atendimento para uma pessoa, e receber de volta'. As duas são citadas por " +
    "trabalho já mergeado; renumerar quebraria referência existente para arrumar aparência.",
  J10:
    "anterior a este gate (2026-08-28): 'Marca própria: o revendedor põe a cara dele no sistema' " +
    "e 'Instalação fresca com a marca do revendedor'. Mesmo custo de renumeração.",
};

interface Jornada {
  numero: string;
  titulo: string;
  linha: number;
}

function jornadas(): Jornada[] {
  const texto = readFileSync(MAPA, "utf8");
  const fora: Jornada[] = [];
  texto.split("\n").forEach((l, i) => {
    const m = /^## (J\d+) — (.+)$/.exec(l);
    if (m) fora.push({ numero: m[1]!, titulo: m[2]!, linha: i + 1 });
  });
  return fora;
}

function porNumero(): Map<string, Jornada[]> {
  const mapa = new Map<string, Jornada[]>();
  for (const j of jornadas()) {
    const lista = mapa.get(j.numero) ?? [];
    lista.push(j);
    mapa.set(j.numero, lista);
  }
  return mapa;
}

describe("número de jornada é único", () => {
  it("o parser ENXERGA as jornadas (senão ele mede o vazio e passa)", () => {
    const todas = jornadas();
    expect(
      todas.length,
      `${MAPA} não rendeu jornada nenhuma — a regex quebrou, o arquivo não ficou vazio`,
    ).toBeGreaterThan(10);
    expect(todas.every((j) => /^J\d+$/.test(j.numero))).toBe(true);
  });

  it("nenhum número novo é usado duas vezes", () => {
    const novas = [...porNumero().entries()]
      .filter(([n, lista]) => lista.length > 1 && !(n in COLISOES_CONGELADAS))
      .map(([n, lista]) => `${n}: ${lista.map((j) => `linha ${j.linha} "${j.titulo}"`).join("  ×  ")}`);

    expect(
      novas,
      "duas jornadas com o MESMO número. O git une isto sem reclamar — para ele são duas " +
        "adições em pontos diferentes —, então a colisão só aparece aqui. Número de jornada é " +
        "referência: com dois iguais, uma citação passa a apontar para a jornada de outra " +
        "pessoa. Escolha o próximo número livre e renumere os casos junto (J<n>.1, J<n>.2, …):\n  " +
        novas.join("\n  "),
    ).toEqual([]);
  });

  it("colisão congelada que foi PAGA sai da lista", () => {
    const mapa = porNumero();
    const obsoletas = Object.keys(COLISOES_CONGELADAS).filter(
      (n) => (mapa.get(n)?.length ?? 0) <= 1,
    );
    expect(
      obsoletas,
      "estes números não colidem mais — tire-os de `COLISOES_CONGELADAS`, porque " +
        "allowlist que não encolhe deixa de descrever a dívida e passa a autorizar a próxima",
    ).toEqual([]);
  });

  it("toda colisão congelada carrega motivo escrito", () => {
    const semMotivo = Object.entries(COLISOES_CONGELADAS)
      .filter(([, motivo]) => motivo.trim().length < 40)
      .map(([n]) => n);
    expect(
      semMotivo,
      "dívida sem motivo escrito é dívida que ninguém sabe se ainda vale — a próxima pessoa " +
        "lê a linha e não o porquê",
    ).toEqual([]);
  });
});
