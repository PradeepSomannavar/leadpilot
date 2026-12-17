import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const MAP = "docs/testing/user-journey-map.md";

const COLISOES_CONGELADAS: Record<string, string> = {
  J8:
    "anterior a este gate (2026-08-28): 'O cliente não morre por falta de resposta' e " +
    "'Passar o atendimento para uma pessoa, e receber de volta'. As duas são citadas por " +
    "trabalho já mergeado; renumerar quebraria referência existente para arrumar aparência.",
  J10:
    "anterior a este gate (2026-08-28): 'Marca própria: o revendedor põe a cara dele no sistema' " +
    "e 'Instalação fresca com a marca do revendedor'. Mesmo custo de renumeração.",
};

interface Journey {
  numero: string;
  titulo: string;
  linha: number;
}

function jornadas(): Journey[] {
  const text = readFileSync(MAP, "utf8");
  const out: Journey[] = [];
  text.split("\n").forEach((l, i) => {
    const m = /^## (J\d+) — (.+)$/.exec(l);
    if (m) out.push({ numero: m[1]!, titulo: m[2]!, linha: i + 1 });
  });
  return out;
}

function byNumber(): Map<string, Journey[]> {
  const map = new Map<string, Journey[]>();
  for (const j of jornadas()) {
    const list = map.get(j.numero) ?? [];
    list.push(j);
    map.set(j.numero, list);
  }
  return map;
}

describe("journey number is unique", () => {
  it("the parser SEES the journeys (otherwise it measures the void and passes)", () => {
    const all = jornadas();
    expect(
      all.length,
      `${MAP} não rendeu jornada nenhuma — a regex quebrou, o arquivo não ficou vazio`,
    ).toBeGreaterThan(10);
    expect(all.every((j) => /^J\d+$/.test(j.numero))).toBe(true);
  });

  it("no new number is used twice", () => {
    const newValue = [...byNumber().entries()]
      .filter(([n, list]) => list.length > 1 && !(n in COLISOES_CONGELADAS))
      .map(([n, list]) => `${n}: ${list.map((j) => `linha ${j.linha} "${j.titulo}"`).join("  ×  ")}`);

    expect(
      newValue,
      "duas jornadas com o MESMO número. O git une isto sem reclamar — para ele são duas " +
        "adições em pontos diferentes —, então a colisão só aparece aqui. Número de jornada é " +
        "referência: com dois iguais, uma citação passa a apontar para a jornada de outra " +
        "pessoa. Escolha o próximo número livre e renumere os casos junto (J<n>.1, J<n>.2, …):\n  " +
        newValue.join("\n  "),
    ).toEqual([]);
  });

  it("frozen collision that was PAID is removed from the list", () => {
    const map = byNumber();
    const obsoletas = Object.keys(COLISOES_CONGELADAS).filter(
      (n) => (map.get(n)?.length ?? 0) <= 1,
    );
    expect(
      obsoletas,
      "estes números não colidem mais — tire-os de `COLISOES_CONGELADAS`, porque " +
        "allowlist que não encolhe deixa de descrever a dívida e passa a autorizar a próxima",
    ).toEqual([]);
  });

  it("every frozen collision carries a written reason", () => {
    const withoutReason = Object.entries(COLISOES_CONGELADAS)
      .filter(([, reason]) => reason.trim().length < 40)
      .map(([n]) => n);
    expect(
      withoutReason,
      "dívida sem motivo escrito é dívida que ninguém sabe se ainda vale — a próxima pessoa " +
        "lê a linha e não o porquê",
    ).toEqual([]);
  });
});
