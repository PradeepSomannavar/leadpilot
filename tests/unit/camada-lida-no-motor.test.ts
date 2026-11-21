import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

const PONTOS_DE_CONSUMO: Array<{ arquivo: string; knob: string }> = [
  { arquivo: "lib/agent-engine/agent/inbound-turn.ts", knob: "deps.knobs.jailbreak !== undefined" },
  {
    arquivo: "lib/agent-engine/agent/inbound-turn.ts",
    knob: "deps.knobs.promiseSemantic?.enabled === true",
  },
  {
    arquivo: "lib/agent-engine/agent/followup-turn.ts",
    knob: "deps.knobs.promiseSemantic?.enabled === true",
  },
];

function fonte(arquivo: string): string {
  return readFileSync(path.join(RAIZ, arquivo), "utf8");
}

describe("a escolha da organização é lida onde a camada é consumida", () => {
  it("os pontos de consumo ainda existem — controle positivo", () => {
    // Sem isto, um refactor que mudasse a forma do knob faria todas as asserções
    // abaixo passarem por não encontrar nada: verde de instrumento morto.
    for (const p of PONTOS_DE_CONSUMO) {
      expect(
        fonte(p.arquivo).includes(p.knob),
        `o knob \`${p.knob}\` não existe mais em ${p.arquivo} — ENSINE ESTA LISTA ` +
          "antes de assumir que o ponto sumiu.",
      ).toBe(true);
    }
  });

  it("todo knob de ambiente passa pela função de precedência", () => {
    const fora: string[] = [];
    for (const p of PONTOS_DE_CONSUMO) {
      const texto = fonte(p.arquivo);
      const i = texto.indexOf(p.knob);
      const janela = texto.slice(Math.max(0, i - 120), i);
      if (!janela.includes("camadaLigada(")) fora.push(`${p.arquivo} → ${p.knob}`);
    }

    expect(
      fora,
      "Este knob vem do `.env` do worker e vale para a instalação inteira. Sem " +
        "`camadaLigada(escolhaDaOrg, knob)`, a escolha que a organização faz na tela é " +
        "gravada no banco e IGNORADA pelo motor — um interruptor que mente, que é pior " +
        "que interruptor nenhum.\n",
    ).toEqual([]);
  });

  it("os três pontos são lidos com UMA leitura por turno, não uma por ponto", () => {
    for (const arquivo of new Set(PONTOS_DE_CONSUMO.map((p) => p.arquivo))) {
      const ocorrencias = fonte(arquivo).split("lerCamadasDaOrg(").length - 1;
      // 1 import + 1 chamada = 2. Mais que isso é uma segunda leitura no mesmo
      // arquivo.
      expect(ocorrencias, `${arquivo} lê as camadas mais de uma vez por turno`).toBeLessThanOrEqual(2);
      expect(ocorrencias, `${arquivo} não lê as camadas`).toBeGreaterThan(0);
    }
  });
});
