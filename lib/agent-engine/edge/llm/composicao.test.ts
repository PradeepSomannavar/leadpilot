import { jsonSchema, tool, type ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { measureComposition } from "./composicao";
import { DEFAULT_SCHEMA_WITHOUT_DEFAULTS, schemaForProvider, stablePrefixHash } from "./stable-prefix";


function goldenInput() {
  return {
    system: "Você atende a Loja Exemplo. Responda em português, com frases curtas.",
    tools: {
      salvar_nota: tool({
        description: "Salva uma nota sobre o lead.",
        inputSchema: z.object({ titulo: z.string(), corpo: z.string().max(500) }),
      }),
      buscar_produto: tool({
        description: "Busca um produto no catálogo.",
        inputSchema: jsonSchema({
          type: "object",
          properties: { termo: { type: "string" } },
          required: ["termo"],
          additionalProperties: false,
        }),
      }),
    },
  };
}
const HASH_GOLDEN = "18075b5218335a03ba6363128b064f0898f150135e910f6aa6cd283e5bc318a4";

describe("medirComposicao", () => {
  it("without tools, charsFerramentas is 0 even with system (naive subtraction would yield the label)", async () => {
    const c = await measureComposition({ system: "sou o sistema", messages: [] });
    expect(c.charsSistema).toBe("sou o sistema".length);
    expect(c.charsFerramentas).toBe(0);
  });

  it("the hash belongs to the stable prefix: the same literal as the golden test", async () => {
    const c = await measureComposition({ ...goldenInput(), messages: [] });
    expect(c.prefixoHash).toBe(HASH_GOLDEN);
    expect(c.prefixoHash).toBe(await stablePrefixHash(goldenInput()));
  });

  it("one more tool increases charsFerramentas by at least its description + schema size", async () => {
    const base = await measureComposition({ ...goldenInput(), messages: [] });
    const newItem = tool({ description: "Agenda uma visita.", inputSchema: z.object({ dia: z.string() }) });
    const withMore = await measureComposition({
      system: goldenInput().system,
      tools: { ...goldenInput().tools, agendar: newItem },
      messages: [],
    });

    const schema = await schemaForProvider(newItem.inputSchema, { semPadrao: DEFAULT_SCHEMA_WITHOUT_DEFAULTS });
    const weight = JSON.stringify({ description: newItem.description, inputSchema: schema }).length;
    expect(withMore.charsFerramentas - base.charsFerramentas).toBeGreaterThanOrEqual(weight);
    expect(withMore.charsSistema).toBe(base.charsSistema);
  });

  it("with the schema knob on, measures the wire schema rather than the default schema", async () => {

    const tools = { ver_lead: tool({ description: "Lê um lead.", inputSchema: z.object({ lead_id: z.string().uuid() }) }) };
    const on = await measureComposition({ system: "s", tools, esquemaSemPadrao: true, messages: [] });
    const off = await measureComposition({ system: "s", tools, esquemaSemPadrao: false, messages: [] });
    expect(on.prefixoHash).toBe(await stablePrefixHash({ system: "s", tools, esquemaSemPadrao: true }));
    expect(on.prefixoHash).not.toBe(off.prefixoHash);
    expect(on.charsFerramentas).toBeLessThan(off.charsFerramentas);
  });

  it("messages: counts text, media only increments partesDeMidia, and tool-call counts input JSON", async () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "0123456789" },
      { role: "user", content: [{ type: "file", data: Buffer.from("x"), mediaType: "image/jpeg" }] },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "c1", toolName: "t", input: { a: 1 } }] },
    ];
    const c = await measureComposition({ messages });
    expect(c.charsMensagens).toBe(10 + 7);
    expect(c.partesDeMidia).toBe(1);
  });

  it("without system, charsSistema is 0", async () => {
    const c = await measureComposition({ tools: goldenInput().tools, messages: [] });
    expect(c.charsSistema).toBe(0);
    expect(c.charsFerramentas).toBeGreaterThan(0);
  });
});
