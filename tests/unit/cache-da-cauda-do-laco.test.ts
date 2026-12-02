import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ehOpenRouterOficial } from "@/lib/agent-engine/edge/llm/providers";
import {
  cacheDaCauda,
  corpoDaOpenRouterNoResultado,
  haLacoDeFerramentas,
} from "@/lib/agent-engine/edge/llm/run-model-call";

describe("cacheDaCauda", () => {
  it("⭐ Anthropic with tools loop: 5 min breakpoint at the end of the conversation", () => {
    expect(cacheDaCauda("anthropic", 10)).toEqual({
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral", ttl: "5m" } } },
    });
  });

  it("One step doesn't earn cache: writing without rereading only makes it more expensive", () => {
    expect(cacheDaCauda("anthropic", 1)).toEqual({});
    expect(cacheDaCauda("anthropic", undefined)).toEqual({});
  });

  it("other provider does not receive the option", () => {
    expect(cacheDaCauda("openai", 10)).toEqual({});
  });

  it("engine call uses rule", () => {
    const source = readFileSync("lib/agent-engine/edge/llm/run-model-call.ts", "utf8");
    expect(source).toContain("...cacheDaCauda(cfgUsada.provider, input.maxSteps),");
  });
});

describe("Official OpenRouter and the loop rule", () => {
  it("ehOpenRouterOfficial: pattern and exact host pass; gateway, similar host and garbage, no", () => {
    expect(ehOpenRouterOficial(undefined)).toBe(true);
    expect(ehOpenRouterOficial("https://openrouter.ai/api/v1")).toBe(true);
    expect(ehOpenRouterOficial("https://meu-gateway.exemplo/v1")).toBe(false);
    expect(ehOpenRouterOficial("https://openrouter.ai.exemplo")).toBe(false);
    expect(ehOpenRouterOficial("lixo")).toBe(false);
  });

  it("bodyOfOpenRouterNoResult: only the official OpenRouter stores the body of the response", () => {
    expect(corpoDaOpenRouterNoResultado("openrouter", undefined)).toEqual({ include: { responseBody: true } });
    expect(corpoDaOpenRouterNoResultado("openrouter", "https://meu-gateway.exemplo/v1")).toEqual({});
    expect(corpoDaOpenRouterNoResultado("openai", undefined)).toEqual({});
  });

  it("haLacoDeFerramentas: one step, or without a roof, is not a bond", () => {
    expect(haLacoDeFerramentas(1)).toBe(false);
    expect(haLacoDeFerramentas(undefined)).toBe(false);
    expect(haLacoDeFerramentas(2)).toBe(true);
  });
});
