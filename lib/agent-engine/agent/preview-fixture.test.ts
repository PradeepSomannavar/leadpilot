import { generateText, tool, type FinishReason, type ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ASSISTED_SILENCE_SCENARIO, previewFixtureRegistry } from "./preview-fixture";
import { createFakeRegistry } from "../edge/llm/providers";
import { HUMAN_REQUEST_INSTRUCTION, previewContinuesUntilProposal } from "./proposal-under-request";


type TerminoDoProvider = Exclude<FinishReason, "interrupted">;

async function generate(system: string, messages: ModelMessage[]) {
  const factory = previewFixtureRegistry().anthropic;
  if (!factory) throw new Error("O provedor controlado do cenário não existe.");
  const bodies: string[] = [];
  await generateText({
    model: factory("local-test-key", "test-model"),
    system,
    messages,
    tools: {
      send_message: tool({
        inputSchema: z.object({ body: z.string() }),
        execute: async ({ body }) => {
          bodies.push(body);
          return { ok: true };
        },
      }),
    },
  });
  return bodies;
}

const inbound: ModelMessage = { role: "user", content: "Bom dia! Como posso ajudar?" };

describe("QA provider remains silent until receiving a human request", () => {
  it("journey's first call stays silent", async () => {
    expect(await generate(ASSISTED_SILENCE_SCENARIO, [inbound])).toEqual([]);
  });

  it("the same text starts proposing with human instructions in the conversation", async () => {
    expect(await generate(ASSISTED_SILENCE_SCENARIO, [
      inbound,
      { role: "user", content: HUMAN_REQUEST_INSTRUCTION },
    ])).toEqual(["Good morning! Can I help with your order?"]);
  });

  it("ordinary scenario preserves its previous response", async () => {
    expect(await generate("Ajude com informações confirmadas.", [inbound])).toEqual([
      "Hi! I can help with the service information. What would you like to know?",
    ]);
  });
});

describe("empty real-SDK output permits human request only after stop termination", () => {
  it.each<TerminoDoProvider>([
    "stop", "content-filter", "error", "other", "length", "tool-calls",
  ])("preserves and decides using controlled-provider finish reason %s", async (finishReason) => {
    const factory = createFakeRegistry(async () => ({
      content: [],
      finishReason: { unified: finishReason, raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 0, text: 0, reasoning: 0 },
      },
      warnings: [],
    })).anthropic;
    if (!factory) throw new Error("O provedor controlado do cenário não existe.");
    const result = await generateText({
      model: factory("local-test-key", "test-model"),
      messages: [inbound],
    });

    expect(result.text).toBe("");
    expect(result.finishReason).toBe(finishReason);
    expect(previewContinuesUntilProposal({
      candidatos: 0,
      propostas: 0,
      impedimentos: [],
      tentativasDeEnvio: 0,
      textoEscrito: result.text,
      inboundsSemResposta: 2,
      finishReason: result.finishReason,
      saidaTruncada: false,
      tetoDePassosAtingido: false,
    })).toBe(finishReason === "stop");
  });
});
