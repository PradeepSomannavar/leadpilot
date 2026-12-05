import { describe, expect, it } from "vitest";

import { BEFORE_SEND_GATES } from "@/lib/agent-engine/guardrails/before-send";
import { CONFIGURABLE_LAYERS } from "@/lib/agent-engine/guardrails/camadas-da-org";
import {
  OUTPUT_CHECKS,
  INPUT_CHECK,
} from "@/lib/ai/guardrails/lista-de-conferencia";

const inChain = BEFORE_SEND_GATES.map((g) => g.name);
const inScreen = OUTPUT_CHECKS.map((c) => c.nome);

describe("the list on the screen matches the chain that runs", () => {
  it("both lists exist and are not empty — positive control", () => {


    expect(inChain.length).toBeGreaterThan(5);
    expect(inScreen.length).toBe(inChain.length);
  });

  it("no conference that RODA is off screen", () => {
    const invisiveis = inChain.filter((n) => !inScreen.includes(n));
    expect(
      invisiveis,
      "estas conferências acontecem e o dono do negócio não sabe — quando barrarem, " +
        "ele não vai entender o que barrou.\n",
    ).toEqual([]);
  });

  it("no screen conference stops ROTATING", () => {
    const inventadas = inScreen.filter((n) => !inChain.includes(n));
    expect(
      inventadas,
      "a tela promete proteção que a cadeia não faz. Prometer e não fazer é pior " +
        "que não prometer.\n",
    ).toEqual([]);
  });

  it("the ORDER is the same — it is information, not aesthetics", () => {
    expect(inScreen).toEqual([...inChain]);
  });

  it("the INPUT conference is left out of the output list, on purpose", () => {


    expect(inChain).not.toContain(INPUT_CHECK.nome);
  });

  it("each conference says what it protects, and those without a choice say why", () => {
    for (const c of [...OUTPUT_CHECKS, INPUT_CHECK]) {
      expect(c.rotulo.length, `${c.nome} sem rótulo`).toBeGreaterThan(10);
      expect(c.oQueProtege.length, `${c.nome} não diz o que protege`).toBeGreaterThan(30);
      if (c.escolha === null) {


        expect(
          c.porQueNaoSeDesliga.length,
          `${c.nome} não pode ser desligada e não diz por quê`,
        ).toBeGreaterThan(30);
      } else {
        expect(c.escolha.custo, `${c.nome} é configurável e não diz o custo`).toMatch(
          c.escolha.consultaModelo ? /Consultation/i : /não custa/i,
        );
      }
    }
  });

  it("configurable layers point to keys that the table knows", () => {
    const declared = [...OUTPUT_CHECKS, INPUT_CHECK]
      .map((c) => c.camada)
      .filter((c): c is NonNullable<typeof c> => c !== null);

    expect(new Set(declared)).toEqual(new Set(CONFIGURABLE_LAYERS));



    for (const c of [...OUTPUT_CHECKS, INPUT_CHECK]) {
      if (c.escolha !== null) {
        expect(c.camada, `${c.nome} é configurável e não diz qual camada grava`).not.toBeNull();
      } else {
        expect(c.camada, `${c.nome} não é escolha e mesmo assim aponta uma camada`).toBeNull();
      }
    }
  });

  it("no screen text loads internal vocabulary", () => {


    for (const c of [...OUTPUT_CHECKS, INPUT_CHECK]) {
      const text = `${c.rotulo} ${c.oQueProtege} ${c.porQueNaoSeDesliga}`.toLowerCase();
      for (const jargao of ["gate", "before_send", "payload", "veto", "runtime", "_id"]) {
        expect(text, `jargão "${jargao}" no texto de ${c.nome}`).not.toContain(jargao);
      }
    }
  });
});
