import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

import { resolveLanguageModel } from "@/lib/ai/gateway";

beforeEach(() => {
  for (const k of Object.keys(envMock)) delete envMock[k];
});

describe("resolveLanguageModel", () => {
  it("with Vercel gateway, returns the routing/billing STRING", () => {
    envMock.AI_GATEWAY_API_KEY = "gw-key";
    expect(resolveLanguageModel("anthropic/claude-haiku-4-5")).toBe(
      "anthropic/claude-haiku-4-5",
    );
  });

  it("with only ANTHROPIC_API_KEY, returns a PROVIDER, not a string (worker bug)", () => {
    envMock.ANTHROPIC_API_KEY = "sk-ant-xxx";
    const model = resolveLanguageModel("anthropic/claude-haiku-4-5");
    expect(model).not.toBeNull();
    expect(typeof model).not.toBe("string");
  });

  it("with OPENROUTER_API_KEY, returns a provider (OpenRouter ids use provider/model)", () => {
    envMock.OPENROUTER_API_KEY = "sk-or-xxx";
    const model = resolveLanguageModel("anthropic/claude-haiku-4-5");
    expect(model).not.toBeNull();
    expect(typeof model).not.toBe("string");
  });

  it("Vercel gateway takes precedence over OpenRouter", () => {
    envMock.AI_GATEWAY_API_KEY = "gw-key";
    envMock.OPENROUTER_API_KEY = "sk-or-xxx";
    expect(typeof resolveLanguageModel("anthropic/claude-haiku-4-5")).toBe("string");
  });

  it("openai/* id uses OpenAI provider when only OPENAI_API_KEY exists", () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    const model = resolveLanguageModel("openai/gpt-4o-mini");
    expect(model).not.toBeNull();
    expect(typeof model).not.toBe("string");
  });

  it("without any key, returns null so the caller can SKIP with a clear reason", () => {
    expect(resolveLanguageModel("anthropic/claude-haiku-4-5")).toBeNull();
  });

  it("a wrong key for the id prefix also returns null without inventing a provider", () => {

    envMock.OPENAI_API_KEY = "sk-openai";
    expect(resolveLanguageModel("anthropic/claude-haiku-4-5")).toBeNull();
  });
});
