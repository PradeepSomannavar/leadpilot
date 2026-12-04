import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { generateFormOutreach } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { formatForWhatsApp } from "@/lib/agent-engine/agent/formato-whatsapp";

vi.mock("@/lib/agent-engine/agent/agent-config", () => ({
  loadPublishedAgentConfigById: async () => ({
    systemPrompt: "Você atende a clínica.",
    model: "m",
    provider: "anthropic",
    credentialId: null,
  }),
}));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({
  runModelCall: async () => ({ result: { text: "## **Hola**\\n\\nTenemos **2x1** hoy." } }),
}));

describe("formatarParaWhatsApp", () => {
  it("replaces literal \\n with a real newline (measured case)", () => {
    expect(
      formatForWhatsApp("¡Claro, Ana Claudia! 😊 Tómate tu tiempo.\\n\\nCualquier duda, aquí estoy."),
    ).toBe("¡Claro, Ana Claudia! 😊 Tómate tu tiempo.\n\nCualquier duda, aquí estoy.");
  });

  it("converts Markdown bold to WhatsApp bold", () => {
    expect(formatForWhatsApp("✨ **Endolifting de papada**: desde S/ 1,100")).toBe(
      "✨ *Endolifting de papada*: desde S/ 1,100",
    );
  });

  it("Markdown headings become bold", () => {
    expect(formatForWhatsApp("## Nuestros servicios\nEndolifting")).toBe(
      "*Nuestros servicios*\nEndolifting",
    );
  });

  it("leaves existing WhatsApp bold unchanged", () => {
    expect(formatForWhatsApp("El *endolifting* usa láser")).toBe("El *endolifting* usa láser");
  });

  it("collapses excessive blank lines and trims ends", () => {
    expect(formatForWhatsApp("  Hola 😊 \n\n\n\n¿En qué te ayudo?  ")).toBe("Hola 😊\n\n¿En qué te ayudo?");
  });
});

describe("formatarParaWhatsApp — non-emphasis text is unchanged", () => {
  it("links with __ in query strings remain intact", () => {
    const link = "Pague aqui: https://loja.com/p?__hstc=123&__hssc=456";
    expect(formatForWhatsApp(link)).toBe(link);
  });

  it("** and __ inside words (passwords, codes) remain intact", () => {
    expect(formatForWhatsApp("Código: ab**cd**ef")).toBe("Código: ab**cd**ef");
    expect(formatForWhatsApp("ref a__b__c")).toBe("ref a__b__c");
  });

  it("link paths containing __ remain intact", () => {
    expect(formatForWhatsApp("Veja https://x.com/__init__")).toBe("Veja https://x.com/__init__");
    expect(formatForWhatsApp("https://x.com/__init__/docs")).toBe("https://x.com/__init__/docs");
    expect(formatForWhatsApp("o arquivo __init__.py")).toBe("o arquivo __init__.py");
  });

  it("emphasis next to punctuation still converts, and __x__ is bold", () => {
    expect(formatForWhatsApp("(**Oferta**), __hoje__!")).toBe("(*Oferta*), *hoje*!");
  });
});

describe("formatarParaWhatsApp — headings containing bold", () => {

  it("does not return double asterisks", () => {
    expect(formatForWhatsApp("## **Nuestros servicios**\nEndolifting")).toBe(
      "*Nuestros servicios*\nEndolifting",
    );
  });

  it("bold within a heading does not become nested bold", () => {
    expect(formatForWhatsApp("### Planos com **Básico**")).toBe("*Planos com Básico*");
    expect(formatForWhatsApp("## *Já no formato*")).toBe("*Já no formato*");
  });
});

describe("send_message formats BEFORE the send chain", () => {


  const source = readFileSync(join(__dirname, "inbound-turn.ts"), "utf8");
  const execute = source.slice(source.indexOf("send_message: tool({"));

  it("formats the model body before the empty-body check and runBeforeSend", () => {
    const formats = execute.indexOf("formatarParaWhatsApp(");
    expect(formats).toBeGreaterThan(-1);
    expect(execute.indexOf("if (semConteudoVisivel(body)) {")).toBeGreaterThan(-1);
    expect(formats).toBeLessThan(execute.indexOf("if (semConteudoVisivel(body)) {"));
    expect(formats).toBeLessThan(execute.indexOf("runBeforeSend("));
  });
});

describe("AI-written automation messages use the same format", () => {


  it("gerarAbordagemDeFormulario returns already formatted text", async () => {
    const r = await generateFormOutreach({} as never, {} as never, {
      tenantId: "t",
      agentId: "a",
      leadId: "l",
      instrucao: "Cumprimente.",
      dados: {},
      origemDaAbordagem: "automacao",
    });
    expect(r).toEqual({ ok: true, texto: "*Hola*\n\nTenemos *2x1* hoy." });
  });
});
