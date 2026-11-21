import { describe, expect, it } from "vitest";

import {
  redacaoQuePassaNaJanela,
  redacoesDoPasso,
  redacoesNaOrdemDaVez,
  redacaoDaVez,
} from "@/lib/followup/variacoes-do-passo";
import { SPINNING_DEFAULTS, type SpinningKnobs } from "@/lib/agent-engine/spinning/defaults";
import { hashNormalized, normalizeCopy } from "@/lib/agent-engine/spinning/engine";

const KNOBS: SpinningKnobs = { ...SPINNING_DEFAULTS };
const CONTATO = "contato-1";

/** A janela como o store a entrega: normalizada + hash, mais recente primeiro. */
function janela(...textos: string[]) {
  return textos.map((texto) => {
    const normalizedText = normalizeCopy(texto);
    return { normalizedText, normalizedHash: hashNormalized(normalizedText) };
  });
}

const A = "Oi Ana, separamos uma condição especial para você e para a sua equipe.";
const B = "Ana, o time liberou uma condição especial e eu queria te contar hoje.";
const C = "Passando para falar da condição que abrimos: ela vale até sexta, Ana.";

describe("redacoesNaOrdemDaVez", () => {
  it("a preferida da rotação vem primeiro, e a volta não repete redação", () => {
    const redacoes = [A, B, C];
    for (let enviados = 0; enviados < 6; enviados++) {
      const ordem = redacoesNaOrdemDaVez(redacoes, CONTATO, enviados);
      expect(ordem[0]).toBe(redacaoDaVez(redacoes, CONTATO, enviados));
      expect(new Set(ordem).size).toBe(3);
      expect(ordem).toHaveLength(3);
    }
  });

  it("passo de redação única devolve a mesma lista de um", () => {
    expect(redacoesNaOrdemDaVez(["única"], CONTATO, 7)).toEqual(["única"]);
  });

  it("é determinística: o mesmo estado devolve a mesma ordem", () => {
    expect(redacoesNaOrdemDaVez([A, B, C], CONTATO, 2)).toEqual(redacoesNaOrdemDaVez([A, B, C], CONTATO, 2));
  });
});

describe("redacaoQuePassaNaJanela", () => {
  it("⭐ janela vazia: sai a preferida da rotação — byte a byte o de hoje", () => {
    const ordem = redacoesNaOrdemDaVez([A, B, C], CONTATO, 0);
    expect(redacaoQuePassaNaJanela(ordem, [], KNOBS)).toBe(ordem[0]);
  });

  it("⭐ escolhe a de MENOR colisão — e não a primeira que ainda passa", () => {
    const ordem = redacoesNaOrdemDaVez([A, B, C], CONTATO, 0);
    expect(redacaoQuePassaNaJanela(ordem, janela(A, B), KNOBS)).toBe(C);
  });

  it("⭐ quando TODAS colidem devolve null — é o sinal para ADIAR, não para pular", () => {
    expect(redacaoQuePassaNaJanela([A, B, C], janela(A, A, B, B, C, C), KNOBS)).toBeNull();
  });

  it("texto curto é isento pela allowlist da própria trava e passa", () => {
    const curtinho = "ok";
    expect(redacaoQuePassaNaJanela([curtinho], janela(curtinho, curtinho, curtinho), KNOBS)).toBe(curtinho);
  });

  it("empate de colisão fica com a preferida da rotação", () => {
    // Sem nada na janela, A e B empatam em zero colisões: sai a primeira.
    const ordem = redacoesNaOrdemDaVez([A, B], CONTATO, 3);
    expect(redacaoQuePassaNaJanela(ordem, [], KNOBS)).toBe(ordem[0]);
  });
});

describe("o número de envios que a janela aceita (a conta da issue)", () => {
  function enviosAceitos(redacoes: string[], limite = 8): string[] {
    const aceitas: string[] = [];
    let janelaAtual = janela();
    for (let volta = 0; volta < limite; volta++) {
      const ordem = redacoesNaOrdemDaVez(redacoes, `contato-${volta}`, 0);
      const escolhida = redacaoQuePassaNaJanela(ordem, janelaAtual, KNOBS);
      if (escolhida === null) break;
      aceitas.push(escolhida);
      janelaAtual = [...janela(escolhida), ...janelaAtual];
    }
    return aceitas;
  }

  it("três redações realmente distintas passam MAIS que três trocando só a saudação", () => {
    const saudacao = [
      "Oi Ana, separamos uma condição especial para você e para a sua equipe hoje.",
      "Olá Ana, separamos uma condição especial para você e para a sua equipe hoje.",
      "E aí Ana, separamos uma condição especial para você e para a sua equipe hoje.",
    ];
    const aceitasComSaudacao = enviosAceitos(saudacao);
    const aceitasDistintas = enviosAceitos([A, B, C]);

    // A troca de saudação não engana a janela: ela para antes.
    expect(aceitasComSaudacao.length).toBeLessThan(aceitasDistintas.length);
    expect(aceitasDistintas.length).toBeGreaterThanOrEqual(3);
  });

  it("redação única continua parando na trava — a janela não inventa texto", () => {
    expect(enviosAceitos([A]).length).toBeLessThanOrEqual(2);
  });
});

describe("redacoesDoPasso segue a fonte das redações", () => {
  it("body primeiro, variações depois", () => {
    expect(redacoesDoPasso({ body: A, variacoes: [B, C] })).toEqual([A, B, C]);
  });
});
