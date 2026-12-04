import { createAnthropic } from "@ai-sdk/anthropic";
import { generateObject, generateText } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const REPLY = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text: '{"ok":true}' }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

function capturing(modelId: string) {
  const bodies: Record<string, unknown>[] = [];
  const model = createAnthropic({
    apiKey: "chave-falsa-do-teste",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ ...REPLY, model: modelId }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  })(modelId);
  return { model, corpos: bodies };
}

const REJECT_SAMPLING = [
  "claude-haiku-5-5",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5",
];

describe("sampling is not sent to Claude models that reject it", () => {
  it.each(REJECT_SAMPLING)("%s: generateText without temperature/top_p/top_k", async (id) => {
    const { model, corpos: bodies } = capturing(id);
    await generateText({
      model,
      prompt: "oi",
      temperature: 0.4,
      topP: 0.9,
      topK: 40,
      maxOutputTokens: 64,
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("temperature");
    expect(bodies[0]).not.toHaveProperty("top_p");
    expect(bodies[0]).not.toHaveProperty("top_k");
  });

  it.each(REJECT_SAMPLING)(
    "%s: generateObject (the climate meter) without temperature or forced tools",
    async (id) => {
      const { model, corpos: bodies } = capturing(id);
      await generateObject({
        model,
        schema: z.object({ ok: z.boolean() }),
        prompt: "oi",
        temperature: 0,
        maxOutputTokens: 64,
      });
      expect(bodies[0]).not.toHaveProperty("temperature");
      const choice = (bodies[0]?.tool_choice as { type?: string } | undefined)?.type;
      expect(["any", "tool"]).not.toContain(choice);
    },
  );

  it("control: Haiku 4.5 accepts sampling and still receives it", async () => {
    const { model, corpos: bodies } = capturing("claude-haiku-4-5");
    await generateText({ model, prompt: "oi", temperature: 0.4, maxOutputTokens: 64 });
    expect(bodies[0]).toHaveProperty("temperature", 0.4);
  });
});
