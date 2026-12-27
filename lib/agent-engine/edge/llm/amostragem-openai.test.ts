import { createOpenAI } from "@ai-sdk/openai";
import { generateObject, generateText } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

function capturing(modelId: string) {
  const bodies: Record<string, unknown>[] = [];
  const model = createOpenAI({
    apiKey: "chave-falsa-do-teste",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      throw new Error("PARADA_DE_TESTE");
    },
  })(modelId);
  return { model, corpos: bodies };
}

describe("sampling is not sent to GPT-6", () => {
  it.each(["gpt-6-luna", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra"])(
    "%s: generateText and generateObject",
    async (id) => {
      const { model, corpos: bodies } = capturing(id);
      await generateText({ model, prompt: "oi", temperature: 0.4, topP: 0.9, maxRetries: 0 }).catch(
        () => {},
      );
      await generateObject({
        model,
        schema: z.object({ ok: z.boolean() }),
        prompt: "oi",
        temperature: 0,
        maxRetries: 0,
      }).catch(() => {});
      expect(bodies).toHaveLength(2);
      for (const body of bodies) {
        expect(body).not.toHaveProperty("temperature");
        expect(body).not.toHaveProperty("top_p");
      }
    },
  );

  it("control: gpt-4o-mini accepts sampling and still receives it", async () => {
    const { model, corpos: bodies } = capturing("gpt-4o-mini");
    await generateText({ model, prompt: "oi", temperature: 0.4, maxRetries: 0 }).catch(() => {});
    expect(bodies[0]).toHaveProperty("temperature", 0.4);
  });
});
