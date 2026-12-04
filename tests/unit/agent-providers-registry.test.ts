import { describe, expect, it } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";

describe("createDefaultRegistry", () => {
  it("registers the providers that the screen offers", () => {
    const reg = createDefaultRegistry();
    expect(Object.keys(reg).sort()).toEqual([
      "anthropic",


      "custom",
      "deepseek",
      "google",
      "openai",


      "openai-assinatura",
      "openrouter",
      "requesty",
    ]);
  });
  it("each factory produces a LanguageModel (does not launch when instantiating)", () => {
    const reg = createDefaultRegistry();
    expect(() => reg.anthropic!("k", "claude-sonnet-4-6")).not.toThrow();
    expect(() => reg.openai!("k", "gpt-5")).not.toThrow();
    expect(() => reg.google!("k", "gemini-2.5-pro")).not.toThrow();
    expect(() => reg.openrouter!("k", "meta-llama/llama-3.3-70b-instruct")).not.toThrow();
    expect(() => reg.deepseek!("k", "deepseek-flash")).not.toThrow();
    expect(() => reg.requesty!("k", "openai/gpt-4o-mini")).not.toThrow();

    expect(() => reg.openrouter!("k", "x/y", "https://gateway.exemplo/v1")).not.toThrow();
    expect(() => reg.deepseek!("k", "deepseek-flash", "https://gateway.exemplo/v1")).not.toThrow();
    expect(() => reg.requesty!("k", "openai/gpt-4o-mini", "https://gateway.exemplo/v1")).not.toThrow();
  });

  it("openrouter says Chat Completions, never the /responses endpoint", () => {
    const reg = createDefaultRegistry();
    const template = reg.openrouter!("k", "google/gemini-2.5-flash-lite") as { provider?: string };
    expect(template.provider).toBe("openai.chat");
  });
});
