import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const POINTS_OF_CONSUMPTION: Array<{ arquivo: string; knob: string }> = [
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

function source(file: string): string {
  return readFileSync(path.join(ROOT, file), "utf8");
}

describe("organization choice is read where the layer is consumed", () => {
  it("consumption points still exist — positive control", () => {


    for (const p of POINTS_OF_CONSUMPTION) {
      expect(
        source(p.arquivo).includes(p.knob),
        `o knob \`${p.knob}\` não existe mais em ${p.arquivo} — ENSINE ESTA LISTA ` +
          "antes de assumir que o ponto sumiu.",
      ).toBe(true);
    }
  });

  it("every environment knob goes through the precedence function", () => {
    const out: string[] = [];
    for (const p of POINTS_OF_CONSUMPTION) {
      const text = source(p.arquivo);
      const i = text.indexOf(p.knob);
      const window = text.slice(Math.max(0, i - 120), i);
      if (!window.includes("isLayerEnabled(")) out.push(`${p.arquivo} → ${p.knob}`);
    }

    expect(
      out,
      "Este knob vem do `.env` do worker e vale para a instalação inteira. Sem " +
        "`isLayerEnabled(escolhaDaOrg, knob)`, a escolha que a organização faz na tela é " +
        "gravada no banco e IGNORADA pelo motor — um interruptor que mente, que é pior " +
        "que interruptor nenhum.\n",
    ).toEqual([]);
  });

  it("the three dots are read with ONE reading per turn, not one per dot", () => {
    for (const file of new Set(POINTS_OF_CONSUMPTION.map((p) => p.arquivo))) {
      const incidents = source(file).split("readOrganizationLayers(").length - 1;


      expect(incidents, `${file} lê as camadas mais de uma vez por turno`).toBeLessThanOrEqual(2);
      expect(incidents, `${file} não lê as camadas`).toBeGreaterThan(0);
    }
  });
});
