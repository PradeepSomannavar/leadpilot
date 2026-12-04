import { readFileSync } from "node:fs";
import { join } from "node:path";

import { generateText, stepCountIs, tool, type ToolSet } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { chamadaPeloNomeDoCatalogo } from "./chamada-pelo-nome-do-catalogo";
import { createFakeRegistry } from "./providers";

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

async function run(name: string, input: Record<string, unknown>, tools: ToolSet) {
  let modelCalls = 0;
  const factory = createFakeRegistry(async () => {
    modelCalls += 1;
    if (modelCalls === 1) {
      return {
        content: [{ type: "tool-call" as const, toolCallId: "c1", toolName: name, input: JSON.stringify(input) }],
        finishReason: { unified: "tool-calls" as const, raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    }
    return {
      content: [{ type: "text" as const, text: "pronto" }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: USAGE,
      warnings: [],
    };
  }).anthropic;
  if (!factory) throw new Error("o provedor fake não existe");
  const r = await generateText({
    model: factory("k", "m"),
    prompt: "oi",
    tools,
    stopWhen: stepCountIs(4),
    repairToolCall: chamadaPeloNomeDoCatalogo,
  });
  return { r, chamadasAoModelo: modelCalls };
}

function nativeTools(record: Array<{ nome: string; input: unknown }>): ToolSet {
  return {
    search_knowledge: tool({
      inputSchema: z.object({ query: z.string() }).passthrough(),
      execute: async (input) => {
        record.push({ nome: "search_knowledge", input });
        return { trechos: [] };
      },
    }),
    schedule_followup: tool({
      inputSchema: z.object({ when: z.string(), reason: z.string().optional() }).passthrough(),
      execute: async (input) => {
        record.push({ nome: "schedule_followup", input });
        return { ok: true };
      },
    }),
  };
}

describe("a call using the catalog name goes to the native tool covering it", () => {
  it("crm_search_knowledge executes search_knowledge using only native-declared fields", async () => {
    const record: Array<{ nome: string; input: unknown }> = [];
    const { r } = await run("crm_search_knowledge", { query: "prazo de entrega", limit: 3, assistente_id: "x" }, nativeTools(record));
    expect(record).toEqual([{ nome: "search_knowledge", input: { query: "prazo de entrega" } }]);
    expect(r.steps[0]?.toolResults.map((t) => t.toolName)).toEqual(["search_knowledge"]);
    expect(r.steps[0]?.content.some((c) => c.type === "tool-error")).toBe(false);
  });

  it("crm_schedule_followup executes schedule_followup", async () => {
    const record: Array<{ nome: string; input: unknown }> = [];
    await run("crm_schedule_followup", { when: "2026-11-05T10:00:00-03:00", lead_id: "abc" }, nativeTools(record));
    expect(record).toEqual([{ nome: "schedule_followup", input: { when: "2026-11-05T10:00:00-03:00" } }]);
  });

  it("without the native tool in the turn, the catalog name remains an error (nothing invented)", async () => {
    const record: Array<{ nome: string; input: unknown }> = [];
    const { search_knowledge: _outside, ...withoutSearch } = nativeTools(record);
    const { r } = await run("crm_search_knowledge", { query: "prazo" }, withoutSearch);
    expect(record).toEqual([]);

    const errors = r.steps[0]?.content.filter((c) => c.type === "tool-error") ?? [];
    expect(errors.map((e) => e.toolName)).toEqual(["crm_search_knowledge"]);
  });

  it("a name covered by no native tool remains an error", async () => {
    const record: Array<{ nome: string; input: unknown }> = [];
    const { r } = await run("crm_delete_everything", { query: "x" }, nativeTools(record));
    expect(record).toEqual([]);
    expect(r.steps[0]?.content.some((c) => c.type === "tool-error")).toBe(true);
  });
});

describe("wiring: every model call carries the repair", () => {
  it("the generateText and streamText shared options block includes repairToolCall", () => {
    const source = readFileSync(join(__dirname, "run-model-call.ts"), "utf8");
    const block = source.slice(source.indexOf("const opcoesBase = {"), source.indexOf("if (cfgUsada.provider === PROVEDOR_POR_ASSINATURA)"));
    expect(block).toContain("repairToolCall: chamadaPeloNomeDoCatalogo,");
  });
});
