// tests/unit/agent-split-message.test.ts
import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

import { messageBubbleInstruction, splitIntoBubbles } from "@/lib/agent-engine/agent/split-message";

describe("splitIntoBubbles", () => {
  it("short text becomes a single bubble (trim)", () => {
    expect(splitIntoBubbles("  Olá, tudo bem?  ", 600)).toEqual(["Olá, tudo bem?"]);
  });
  it("empty/whitespace → []", () => {
    expect(splitIntoBubbles("", 600)).toEqual([]);
    expect(splitIntoBubbles("   \n  ", 600)).toEqual([]);
  });
  it("break by paragraph when it fits", () => {
    const out = splitIntoBubbles("Primeiro parágrafo.\n\nSegundo parágrafo.", 30);
    expect(out).toEqual(["Primeiro parágrafo.", "Segundo parágrafo."]);
  });
  it("no bubble exceeds maxChars (break by sentence)", () => {
    const text = "Oi! Como você está hoje? Queria falar do seu pedido. Ele já saiu para entrega.";
    const out = splitIntoBubbles(text, 30);
    expect(out.every((b) => b.length <= 30)).toBe(true);
    expect(out.join(" ")).toContain("pedido");
  });
  it("joins adjacent short sentences to the ceiling", () => {
    const out = splitIntoBubbles("Oi. Tudo bem? Beleza.", 100);
    expect(out).toHaveLength(1);
  });
  it("single word longer than the ceiling goes alone (does not cut in the middle)", () => {
    const big = "a".repeat(50);
    const out = splitIntoBubbles(`curto ${big} fim`, 20);
    expect(out).toContain(big);
    expect(out.every((b) => b.length > 0)).toBe(true);
  });
  it("does not lose text when the period is not followed by a space (decimal price)", () => {
    const out = splitIntoBubbles(
      "Seu pedido de R$149.90 já saiu para entrega hoje as 14h no bairro central.",
      30,
    );
    expect(out.join(" ")).toContain("Seu pedido");
    expect(out.join(" ")).toContain("149");
    expect(out.join(" ")).toContain("central");
  });

  it("never divides a value in reais in the thousand separator (R$ 10,990) between bubbles", () => {
    const out = splitIntoBubbles(
      "Temos a DT3 por R$ 9.990 à vista no Pix ou R$ 10.990 no cartão em até 12x sem juros.",
      40,
    );
    for (const bubble of out) {
      expect(bubble).not.toMatch(/\d\.\s*$/);
    }
    expect(out.join(" ")).toContain("10.990");
    expect(out.join(" ")).toContain("9.990");
  });

  it("does not insert spurious space within a value in reais (R$ 7,990)", () => {
    const out = splitIntoBubbles("O valor é R$ 7.990 à vista no Pix.", 30);
    expect(out.join(" ")).not.toContain("7. 990");
    expect(out.join(" ")).toContain("7.990");
  });
});

describe("splitIntoBubbles — the paragraph is the bubble", () => {
  it("three short paragraphs come out in three bubbles, in order, even though they fit in just one", () => {
    const textLocal = "Olá! Tudo bem? 😊\n\nSim, serve para qualquer modelo.\n\nQuer que eu reserve?";
    expect(splitIntoBubbles(textLocal, 600)).toEqual([
      "Olá! Tudo bem? 😊",
      "Sim, serve para qualquer modelo.",
      "Quer que eu reserve?",
    ]);
  });

  it("the order summary — list on one line per item — comes out in its entirety, with line breaks", () => {
    const summary = [
      "Resumo do seu pedido:",
      "📦 Produto X x1 - R$ 135,00",
      "📍 Rua das Flores, 100, Centro",
      "📌 Ref: em frente à praça",
      "🕚 Amanhã às 11h",
      "💵 Pagamento em dinheiro na entrega",
      "Confirmamos assim?",
    ].join("\n");
    expect(splitIntoBubbles(summary, 600)).toEqual([summary]);
  });

  it("only the paragraph that bursts the ceiling is broken, and within it", () => {
    const textLocal = "Curto.\n\nPrimeira frase longa aqui. Segunda frase longa aqui.";
    expect(splitIntoBubbles(textLocal, 30)).toEqual([
      "Curto.",
      "Primeira frase longa aqui.",
      "Segunda frase longa aqui.",
    ]);
  });
});

describe("messageBubbleInstruction", () => {
  it("Off says nothing to the model", () => {
    expect(messageBubbleInstruction(false)).toBe("");
  });

  it("on asks for ONE send in paragraphs — never multiple send_message calls", () => {
    const t = messageBubbleInstruction(true);
    expect(t).toMatch(/Write each reply in a SINGLE send_message call\./);
    expect(t).toMatch(/A short reply goes in a single paragraph; when it has more than one idea \(presenting an option, asking for details, summarizing what was agreed\), use short paragraphs separated by a blank line — the system delivers each paragraph as a message, in order and with a typing pause, like a person on WhatsApp\./);

    expect(t).toMatch(/A short reply goes in a single paragraph/);
    expect(t).toMatch(/Never call send_message more than once/);
    expect(t).not.toMatch(/(?:several|multiple) messages/i);
  });

  it("the text written as the instructions require comes out in bubbles in paragraphs, in the same order", () => {
    const answer = [
      "Olá! Aqui é a assistente da loja 😊",
      "Sobre o produto: ele usa a pressão da própria torneira para dar um jato forte.",
      "Sai por R$ 135,00, com frete grátis e pagamento na entrega. Quer que eu reserve?",
    ].join("\n\n");
    const bubbles = splitIntoBubbles(answer, 90);
    expect(bubbles).toEqual([
      "Olá! Aqui é a assistente da loja 😊",
      "Sobre o produto: ele usa a pressão da própria torneira para dar um jato forte.",
      "Sai por R$ 135,00, com frete grátis e pagamento na entrega. Quer que eu reserve?",
    ]);
  });

  it("the shift uses this instruction, not its own text", () => {
    const shift = readFileSync("lib/agent-engine/agent/inbound-turn.ts", "utf8");
    expect(shift).toMatch(/messageBubbleInstruction\(agentConfig\?\.splitMessages/);
    expect(shift).not.toMatch(/Prefira várias mensagens curtas/);
  });
});
