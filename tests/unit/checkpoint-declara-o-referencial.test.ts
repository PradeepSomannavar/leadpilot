import { describe, expect, it } from "vitest";

import { CHECKPOINT_INSTRUCTION, ritualBlocks } from "@/lib/agent-engine/agent/inbound-turn";

describe("a instrução do checkpoint declara O QUANDO da próxima ação", () => {
  it("⭐ amarra a próxima ação à resposta que ainda NÃO chegou", () => {
    // Sem referencial, "próxima ação" no fecho do turno é ambígua entre "o que
    // eu acabei de fazer" e "o que farei depois" — e o modelo grava a primeira.
    expect(
      /after the reply/i.test(CHECKPOINT_INSTRUCTION),
      "a instrução não diz que a próxima ação vem DEPOIS da resposta que o agente está esperando",
    ).toBe(true);
  });

  it("⭐ nega explicitamente a pergunta recém-feita", () => {
    // Dizer o que É não basta quando o erro tem um atrator forte. A negação é o
    // que separa a instrução nova da anterior para um modelo pequeno.
    expect(
      /never the question you just asked/i.test(CHECKPOINT_INSTRUCTION),
      "a instrução não proíbe gravar como próxima ação a pergunta que acabou de sair",
    ).toBe(true);
  });

  it("a declaração obrigatória do turno continua dentro da instrução", () => {
    // Guarda contra o conserto quebrar o que já estava certo: `declaracao-do-turno`
    // exige que DECLARACAO_INSTRUCTION esteja aqui, e a concatenação é posicional.
    expect(CHECKPOINT_INSTRUCTION).toContain("No text outside the JSON.");
    expect(CHECKPOINT_INSTRUCTION).toContain('"next_action"');
  });
});

describe("o bloco do checkpoint declara a precedência do histórico", () => {
  const checkpoint = {
    commitments: ["enviar proposta"],
    objections: [],
    next_action: "pedir o e-mail do cliente",
    rolling_summary: "cliente pediu orçamento",
  } as never;

  const blocos = () =>
    ritualBlocks(
      checkpoint as never,
      null,
      { contact: { name: "Client", email: null } } as never,
      "sem notas",
      false,
    ).join("\n");

  it("⭐ o cabeçalho diz que o checkpoint foi escrito ANTES da última mensagem", () => {
    const t = blocos();
    expect(
      /before the customer.s last message/i.test(t),
      "o cabeçalho do checkpoint não diz que ele é anterior à última mensagem do cliente",
    ).toBe(true);
  });

  it("⭐ e diz quem manda quando os dois discordam", () => {
    expect(
      /the history wins/i.test(blocos()),
      "o cabeçalho não declara a precedência: com checkpoint e histórico discordando, o modelo não sabe qual seguir",
    ).toBe(true);
  });

  it("controle positivo: o instrumento enxerga os blocos", () => {
    // Sem isto, um `ritualBlocks` que devolvesse vazio faria as asserções acima
    // falharem por motivo errado — e as de ausência passariam por vacuidade.
    const t = blocos();
    expect(t).toContain("## Previous checkpoint — written BEFORE the customer's last message");
    expect(t).toContain("pedir o e-mail do cliente");
  });
});

describe("cadastro vazio não se apresenta como fato", () => {
  it("⭐ `email: null` no contexto vem com a ressalva de que o histórico pode ter", () => {
    const t = ritualBlocks(
      null,
      null,
      { contact: { name: "Client", email: null } } as never,
      "sem notas",
      false,
    ).join("\n");

    expect(
      /isn't confirmed in the profile|may already have been said|check there before asking again/i.test(t),
      "o contexto apresenta `email: null` como fato — o modelo lê 'não tem e-mail' com autoridade de cadastro e ignora o histórico onde o cliente acabou de dizer",
    ).toBe(true);
  });

  it("cadastro PREENCHIDO não ganha ressalva — ela existe para o vazio", () => {
    // Controle na direção oposta: uma ressalva incondicional ensinaria o modelo
    // a duvidar de dado bom, que é o defeito espelhado.
    const t = ritualBlocks(
      null,
      null,
      { contact: { name: "Client", email: "cliente@exemplo.com" } } as never,
      "sem notas",
      false,
    ).join("\n");

    expect(/isn't confirmed in the profile/i.test(t)).toBe(false);
  });
});
