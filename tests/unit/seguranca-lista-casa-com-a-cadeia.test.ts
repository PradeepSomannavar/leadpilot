import { describe, expect, it } from "vitest";

import { BEFORE_SEND_GATES } from "@/lib/agent-engine/guardrails/before-send";
import { CAMADAS_CONFIGURAVEIS } from "@/lib/agent-engine/guardrails/camadas-da-org";
import {
  CONFERENCIAS_DE_SAIDA,
  CONFERENCIA_DE_ENTRADA,
} from "@/lib/ai/guardrails/lista-de-conferencia";

const naCadeia = BEFORE_SEND_GATES.map((g) => g.name);
const naTela = CONFERENCIAS_DE_SAIDA.map((c) => c.nome);

describe("a lista da tela casa com a cadeia que roda", () => {
  it("as duas listas existem e não estão vazias — controle positivo", () => {
    // Sem isto, um import que passasse a resolver para `undefined` deixaria as
    // comparações abaixo comparando dois vazios: verde por não medir nada.
    expect(naCadeia.length).toBeGreaterThan(5);
    expect(naTela.length).toBe(naCadeia.length);
  });

  it("nenhuma conferência que RODA fica fora da tela", () => {
    const invisiveis = naCadeia.filter((n) => !naTela.includes(n));
    expect(
      invisiveis,
      "estas conferências acontecem e o dono do negócio não sabe — quando barrarem, " +
        "ele não vai entender o que barrou.\n",
    ).toEqual([]);
  });

  it("nenhuma conferência da tela deixa de RODAR", () => {
    const inventadas = naTela.filter((n) => !naCadeia.includes(n));
    expect(
      inventadas,
      "a tela promete proteção que a cadeia não faz. Prometer e não fazer é pior " +
        "que não prometer.\n",
    ).toEqual([]);
  });

  it("a ORDEM é a mesma — ela é informação, não estética", () => {
    expect(naTela).toEqual([...naCadeia]);
  });

  it("a conferência de ENTRADA fica fora da lista de saída, de propósito", () => {
    // Ela roda sobre o que o cliente escreveu, antes da cadeia. Misturá-la faria
    // a ordem acima deixar de ser verdade.
    expect(naCadeia).not.toContain(CONFERENCIA_DE_ENTRADA.nome);
  });

  it("cada conferência diz o que protege, e as sem escolha dizem por quê", () => {
    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      expect(c.rotulo.length, `${c.nome} sem rótulo`).toBeGreaterThan(10);
      expect(c.oQueProtege.length, `${c.nome} não diz o que protege`).toBeGreaterThan(30);
      if (c.escolha === null) {
        // Sem esta linha, o que aparece na tela é uma proibição sem razão — e
        // proibição sem razão é o que faz alguém procurar como contornar.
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

  it("as camadas configuráveis apontam para chaves que a tabela conhece", () => {
    const declaradas = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]
      .map((c) => c.camada)
      .filter((c): c is NonNullable<typeof c> => c !== null);

    expect(new Set(declaradas)).toEqual(new Set(CAMADAS_CONFIGURAVEIS));

    // E o inverso: conferência COM escolha tem de declarar a camada, senão o
    // interruptor não teria o que gravar.
    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      if (c.escolha !== null) {
        expect(c.camada, `${c.nome} é configurável e não diz qual camada grava`).not.toBeNull();
      } else {
        expect(c.camada, `${c.nome} não é escolha e mesmo assim aponta uma camada`).toBeNull();
      }
    }
  });

  it("nenhum texto da tela carrega vocabulário interno", () => {
    // Quem lê é dono de clínica. Repetir na tela de configuração o vocabulário
    // que a conferência `internal_vocabulary` existe para barrar seria irônico.
    for (const c of [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA]) {
      const texto = `${c.rotulo} ${c.oQueProtege} ${c.porQueNaoSeDesliga}`.toLowerCase();
      for (const jargao of ["gate", "before_send", "payload", "veto", "runtime", "_id"]) {
        expect(texto, `jargão "${jargao}" no texto de ${c.nome}`).not.toContain(jargao);
      }
    }
  });
});
