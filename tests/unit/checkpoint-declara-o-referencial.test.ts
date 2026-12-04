import { describe, expect, it } from "vitest";

import { CHECKPOINT_INSTRUCTION, ritualBlocks } from "@/lib/agent-engine/agent/inbound-turn";

describe("the checkpoint instruction declares the WHEN of the next action", () => {
  it("⭐ ties the next action to the response that has NOT yet arrived", () => {


    expect(
      /after the reply/i.test(CHECKPOINT_INSTRUCTION),
      "a instrução não diz que a próxima ação vem DEPOIS da resposta que o agente está esperando",
    ).toBe(true);
  });

  it("⭐ explicitly denies the newly asked question", () => {


    expect(
      /never the question you just asked/i.test(CHECKPOINT_INSTRUCTION),
      "a instrução não proíbe gravar como próxima ação a pergunta que acabou de sair",
    ).toBe(true);
  });

  it("the mandatory declaration of the shift continues within the instruction", () => {


    expect(CHECKPOINT_INSTRUCTION).toContain("No text outside the JSON.");
    expect(CHECKPOINT_INSTRUCTION).toContain('"next_action"');
  });
});

describe("checkpoint block declares history precedence", () => {
  const checkpoint = {
    commitments: ["enviar proposta"],
    objections: [],
    next_action: "pedir o e-mail do cliente",
    rolling_summary: "cliente pediu orçamento",
  } as never;

  const blocks = () =>
    ritualBlocks(
      checkpoint as never,
      null,
      { contact: { name: "Client", email: null } } as never,
      "sem notas",
      false,
    ).join("\n");

  it("⭐ the header says that the checkpoint was written BEFORE the last message", () => {
    const t = blocks();
    expect(
      /before the customer.s last message/i.test(t),
      "o cabeçalho do checkpoint não diz que ele é anterior à última mensagem do cliente",
    ).toBe(true);
  });

  it("⭐ and says who is in charge when the two disagree", () => {
    expect(
      /the history wins/i.test(blocks()),
      "o cabeçalho não declara a precedência: com checkpoint e histórico discordando, o modelo não sabe qual seguir",
    ).toBe(true);
  });

  it("positive control: the instrument sees the blocks", () => {


    const t = blocks();
    expect(t).toContain("## Previous checkpoint — written BEFORE the customer's last message");
    expect(t).toContain("pedir o e-mail do cliente");
  });
});

describe("empty registration does not appear as a fact", () => {
  it("⭐ `email: null` in context comes with the caveat that the history may have", () => {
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

  it("COMPLETED registration does not receive reservations — it exists for the void", () => {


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
