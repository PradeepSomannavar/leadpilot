import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText, type LanguageModel } from "ai";

import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";

afterEach(() => {
  vi.unstubAllGlobals();
});


const ROUTE_RESPONSES_DEEPSEEK = "https://api.deepseek.com/responses";

function interceptarOutput(): { urls: string[]; corpos: Array<Record<string, unknown>> } {
  const urls: string[] = [];
  const corpos: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: { body?: unknown }) => {
      urls.push(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as { url: string }).url,
      );
      corpos.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      throw new Error("PARADA_DE_TESTE");
    }),
  );
  return { urls, corpos };
}

async function trigger(model: LanguageModel): Promise<void> {
  await generateText({ model, prompt: "oi", maxRetries: 0 }).catch(() => {});
}

describe("the route that the SDK takes (why the field)", () => {
  it("deepseek goes to the Responses API — that's what reasoning.effort requires", async () => {
    const { urls } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "disabled" })["deepseek"]!(
      "sk-de-teste",
      "deepseek-flash",
    );
    await trigger(template);
    expect(urls[0]).toBe(ROUTE_RESPONSES_DEEPSEEK);
  });
});

describe("knob on: the DeepSeek body turns off reasoning", () => {
  it("send thinking.type=disabled (the spelling checked in the API)", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "disabled" })["deepseek"]!(
      "sk-de-teste",
      "deepseek-flash",
    );
    await trigger(template);
    expect(corpos[0]?.["thinking"]).toEqual({ type: "disabled" });
  });

  it("send reasoning.effort=none (the spelling that the /responses route reads)", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "disabled" })["deepseek"]!(
      "sk-de-teste",
      "deepseek-flash",
    );
    await trigger(template);
    expect(corpos[0]?.["reasoning"]).toEqual({ effort: "none" });
  });

  it("preserves the rest of the body — it's not a new request, it's the same one with the extra field", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "disabled" })["deepseek"]!(
      "sk-de-teste",
      "deepseek-flash",
    );
    await trigger(template);
    expect(corpos[0]?.["model"]).toBe("deepseek-flash");
    expect(corpos[0]?.["input"]).toBeDefined();
  });
});

describe("default preserved: the provider is in charge of the reasoning", () => {
  it("Without the knob, the DeepSeek body does not carry thinking or reasoning", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry()["deepseek"]!("sk-de-teste", "deepseek-flash");
    await trigger(template);
    expect(corpos[0]?.["thinking"]).toBeUndefined();
    expect(corpos[0]?.["reasoning"]).toBeUndefined();
  });

  it("knob on 'provider' has the same effect as not configuring", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "provider" })["deepseek"]!(
      "sk-de-teste",
      "deepseek-flash",
    );
    await trigger(template);
    expect(corpos[0]?.["thinking"]).toBeUndefined();
    expect(corpos[0]?.["reasoning"]).toBeUndefined();
  });
});

describe("other providers intact — the field is DeepSeek's alone", () => {
  it("Even with the knob turned on, OpenAI does not receive thinking or reasoning", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "disabled" })["openai"]!(
      "sk-de-teste",
      "gpt-4o",
    );
    await trigger(template);
    expect(corpos[0]?.["thinking"]).toBeUndefined();
    expect(corpos[0]?.["reasoning"]).toBeUndefined();
  });

  it("even with the knob turned on, Anthropic does not receive the field", async () => {
    const { corpos } = interceptarOutput();
    const template = createDefaultRegistry({ deepseekThinking: "disabled" })["anthropic"]!(
      "sk-de-teste",
      "claude-sonnet-4-5",
    );
    await trigger(template);
    expect(corpos[0]?.["thinking"]).toBeUndefined();
    expect(corpos[0]?.["reasoning"]).toBeUndefined();
  });
});

describe("the knob reaches from env to config", () => {
  it("DEEPSEEK_THINKING=disabled becomes explicit config", () => {
    expect(llmEdgeConfigFromEnv({ DEEPSEEK_THINKING: "disabled" }).deepseekThinking).toBe(
      "disabled",
    );
  });

  it("absent preserves provider default ('provider')", () => {
    expect(llmEdgeConfigFromEnv({}).deepseekThinking).toBe("provider");
  });

  it("invalid value is rejected with a clear error (same contract as LLM_CACHE_TTL)", () => {
    expect(() => llmEdgeConfigFromEnv({ DEEPSEEK_THINKING: "off" })).toThrow(/DEEPSEEK_THINKING/);
  });
});
