import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { isOfficialOpenRouter } from "@/lib/agent-engine/edge/llm/providers";
import {
  tailCache,
  openRouterBodyInResult,
  hasToolLoop,
} from "@/lib/agent-engine/edge/llm/run-model-call";

describe("tailCache", () => {
  it("⭐ Anthropic with tools loop: 5 min breakpoint at the end of the conversation", () => {
    expect(tailCache("anthropic", 10)).toEqual({
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral", ttl: "5m" } } },
    });
  });

  it("One step doesn't earn cache: writing without rereading only makes it more expensive", () => {
    expect(tailCache("anthropic", 1)).toEqual({});
    expect(tailCache("anthropic", undefined)).toEqual({});
  });

  it("other provider does not receive the option", () => {
    expect(tailCache("openai", 10)).toEqual({});
  });

  it("engine call uses rule", () => {
    const source = readFileSync("lib/agent-engine/edge/llm/run-model-call.ts", "utf8");
    expect(source).toContain("...tailCache(cfgUsada.provider, input.maxSteps),");
  });
});

describe("Official OpenRouter and the loop rule", () => {
  it("ehOpenRouterOfficial: pattern and exact host pass; gateway, similar host and garbage, no", () => {
    expect(isOfficialOpenRouter(undefined)).toBe(true);
    expect(isOfficialOpenRouter("https://openrouter.ai/api/v1")).toBe(true);
    expect(isOfficialOpenRouter("https://meu-gateway.exemplo/v1")).toBe(false);
    expect(isOfficialOpenRouter("https://openrouter.ai.exemplo")).toBe(false);
    expect(isOfficialOpenRouter("lixo")).toBe(false);
  });

  it("bodyOfOpenRouterNoResult: only the official OpenRouter stores the body of the response", () => {
    expect(openRouterBodyInResult("openrouter", undefined)).toEqual({ include: { responseBody: true } });
    expect(openRouterBodyInResult("openrouter", "https://meu-gateway.exemplo/v1")).toEqual({});
    expect(openRouterBodyInResult("openai", undefined)).toEqual({});
  });

  it("hasToolLoop: one step, or without a roof, is not a bond", () => {
    expect(hasToolLoop(1)).toBe(false);
    expect(hasToolLoop(undefined)).toBe(false);
    expect(hasToolLoop(2)).toBe(true);
  });
});
