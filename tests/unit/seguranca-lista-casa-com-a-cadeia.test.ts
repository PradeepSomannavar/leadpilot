import { describe, expect, it } from "vitest";

import { BEFORE_SEND_GATES } from "@/lib/agent-engine/guardrails/before-send";
import { CAMADAS_CONFIGURAVEIS } from "@/lib/agent-engine/guardrails/camadas-da-org";
import {
  CONFERENCIAS_DE_SAIDA,
  CONFERENCIA_DE_ENTRADA,
} from "@/lib/ai/guardrails/lista-de-conferencia";

const inChain = BEFORE_SEND_GATES.map((g) => g.name);
const inScreen = CONFERENCIAS_DE_SAIDA.map((c) => c.nome);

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


    expect(inChain).not.toContain(CONFERENCIA_DE_ENTRADA.nome);
  });

  it("each conference says what it protects, and those without a choice say why", () => {
    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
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
    const declared = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]
      .map((c) => c.camada)
      .filter((c): c is NonNullable<typeof c> => c !== null);

    expect(new Set(declared)).toEqual(new Set(CAMADAS_CONFIGURAVEIS));



    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      if (c.escolha !== null) {
        expect(c.camada, `${c.nome} é configurável e não diz qual camada grava`).not.toBeNull();
      } else {
        expect(c.camada, `${c.nome} não é escolha e mesmo assim aponta uma camada`).toBeNull();
      }
    }
  });

  it("no screen text loads internal vocabulary", () => {


    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      const text = `${c.rotulo} ${c.oQueProtege} ${c.porQueNaoSeDesliga}`.toLowerCase();
      for (const jargao of ["gate", "before_send", "payload", "veto", "runtime", "_id"]) {
        expect(text, `jargão "${jargao}" no texto de ${c.nome}`).not.toContain(jargao);
      }
    }
  });
});
