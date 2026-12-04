import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText, type LanguageModel } from "ai";

import {
  createDefaultRegistry,
  esforcoDeRaciocinioOpenAI,
  modeloOpenAIRaciocina,
} from "@/lib/agent-engine/edge/llm/providers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function interceptarOutput(): { urls: string[]; corpos: Array<Record<string, unknown>> } {
  const urls: string[] = [];
  const corpos: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: { body?: unknown }) => {
      urls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as { url: string }).url);
      corpos.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      throw new Error("PARADA_DE_TESTE");
    }),
  );
  return { urls, corpos };
}

async function trigger(model: LanguageModel): Promise<void> {
  await generateText({ model, prompt: "oi", maxRetries: 0 }).catch(() => {});
}

describe("knob on: OpenAI call takes reasoning.effort", () => {
  it("via registry option", async () => {
    const { urls, corpos } = interceptarOutput();
    await trigger(createDefaultRegistry({ openaiReasoningEffort: "none" })["openai"]!("sk-de-teste", "gpt-6-luna"));
    expect(urls[0]).toBe("https://api.openai.com/v1/responses");
    expect(corpos[0]?.reasoning).toMatchObject({ effort: "none" });
  });

  it("by the environment (OPENAI_REASONING_EFFORT), which is how the operator calls", async () => {
    vi.stubEnv("OPENAI_REASONING_EFFORT", "low");
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry()["openai"]!("sk-de-teste", "gpt-6-luna"));
    expect(corpos[0]?.reasoning).toMatchObject({ effort: "low" });
  });
});

describe("knob set to none/minimal in a model that does not accept turning off reasoning", () => {
  it.each([
    ["gpt-6.1-sol", "none"],
    ["gpt-6-astra", "none"],
    ["gpt-6.1-sol", "minimal"],
    ["gpt-6-astra", "minimal"],
  ] as const)("%s with %s receives low", async (template, esforco) => {
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry({ openaiReasoningEffort: esforco })["openai"]!("sk-de-teste", template));
    expect(corpos[0]?.reasoning).toMatchObject({ effort: "low" });
  });

  it("whoever accepts none continues to receive none (gpt-6-luna, gpt-6-sol, gpt-6.1-terra, line 5.x)", async () => {
    for (const template of ["gpt-6-luna", "gpt-6-sol", "gpt-6.1-terra", "gpt-5.6-terra"]) {
      const { corpos } = interceptarOutput();
      await trigger(createDefaultRegistry({ openaiReasoningEffort: "none" })["openai"]!("sk-de-teste", template));
      expect(corpos[0]?.reasoning, template).toMatchObject({ effort: "none" });
    }
  });



  it.each(["gpt-6-luna", "gpt-6-sol", "gpt-6.1-terra"])("%s with minimal receives none", async (template) => {
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry({ openaiReasoningEffort: "minimal" })["openai"]!("sk-de-teste", template));
    expect(corpos[0]?.reasoning).toMatchObject({ effort: "none" });
  });

  it("effort that the model accepts remains intact", async () => {
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry({ openaiReasoningEffort: "high" })["openai"]!("sk-de-teste", "gpt-6-astra"));
    expect(corpos[0]?.reasoning).toMatchObject({ effort: "high" });
  });
});

describe("knob off or out of scope: nothing is injected", () => {
  it("without the variable, the OpenAI body does not gain reasoning", async () => {
    vi.stubEnv("OPENAI_REASONING_EFFORT", "");
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry()["openai"]!("sk-de-teste", "gpt-6-luna"));
    expect(corpos[0]?.reasoning).toBeUndefined();
  });

  it("OpenAI model WITHOUT reasoning does not receive the field (API would refuse with 400)", async () => {
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry({ openaiReasoningEffort: "none" })["openai"]!("sk-de-teste", "gpt-4.1-nano"));
    expect(corpos[0]?.reasoning).toBeUndefined();
  });

  it("DeepSeek does not inherit the OpenAI knob", async () => {
    const { corpos } = interceptarOutput();
    await trigger(createDefaultRegistry({ openaiReasoningEffort: "none" })["deepseek"]!("sk-de-teste", "deepseek-flash"));
    expect(corpos[0]?.reasoning).toBeUndefined();
  });
});

describe("what models reason", () => {
  it("o*, gpt-5* and gpt-6* families yes; -chat and gpt-4.x do not", () => {
    for (const m of ["gpt-6-luna", "gpt-5.4-mini", "o3", "o4-mini"]) expect(modeloOpenAIRaciocina(m)).toBe(true);
    for (const m of ["gpt-4.1-nano", "gpt-4o-mini", "gpt-5-chat-latest", "gpt-5.2-chat-latest"]) expect(modeloOpenAIRaciocina(m)).toBe(false);
  });
});

describe("validation when reading the knob", () => {
  it("accepts API values, case-insensitive", () => {
    expect(esforcoDeRaciocinioOpenAI(" None ")).toBe("none");
    expect(esforcoDeRaciocinioOpenAI("xhigh")).toBe("xhigh");
    expect(esforcoDeRaciocinioOpenAI(undefined)).toBeNull();
  });

  it("wrong spelling fails immediately, with the list of what is worth", () => {
    expect(() => esforcoDeRaciocinioOpenAI("nenhum")).toThrow(/invalid OPENAI_REASONING_EFFORT/);
  });
});
