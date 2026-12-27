import { describe, expect, it } from "vitest";

import {
  InvalidProviderModelPairError,
  nativeModelProvider,
  validateProviderModelPair,
} from "@/lib/ai/pair-provider-template";

function reasonOf(provider: string, model: string): string {
  const r = validateProviderModelPair(provider, model);
  expect(r.valido).toBe(false);
  return r.valido ? "" : r.motivo;
}

describe("provider+model pair: what is REFUSED", () => {
  it("[a] openai + claude-sonnet-5 — Anthropic's silent default on the wrong provider", () => {

    const reason = reasonOf("openai", "claude-sonnet-5");
    expect(reason).toContain('"anthropic"');
    expect(reason).toContain('"openai"');

    expect(reason).toMatch(/provider/);
    expect(reason).not.toMatch(/[a-z]+_[a-z]+_[a-z]+/);
  });

  it("[a] openai + anthropic/claude-haiku-4-5 — the id route reports the owner", () => {
    const reason = reasonOf("openai", "anthropic/claude-haiku-4-5");
    expect(reason).toContain("anthropic");
    expect(reason).toContain("openai");
  });

  it("[a] openai + openai/claude-sonnet-5 — the route matches, the NAME does not: it is the legacy pair", () => {


    const r = validateProviderModelPair("openai", "openai/claude-sonnet-5");
    expect(r.valido).toBe(false);
    if (!r.valido) expect(r.motivo).toContain("the route \"openai\" announces the model \"claude-sonnet-5\", but the name belongs to the \"anthropic\" family");
  });

  it("[a] google and anthropic refuse a swapped family id", () => {
    expect(validateProviderModelPair("google", "claude-sonnet-5").valido).toBe(false);
    expect(validateProviderModelPair("anthropic", "gpt-5-mini").valido).toBe(false);
    expect(validateProviderModelPair("anthropic", "openai/gpt-5-mini").valido).toBe(false);
    expect(validateProviderModelPair("deepseek", "gemini-2.5-flash").valido).toBe(false);
  });

  it("[b] without provider or model there is no address — explicit refusal, no fallback", () => {
    const withoutProvider = reasonOf("", "claude-sonnet-5");
    expect(withoutProvider).toContain("empty");
    const withoutTemplate = reasonOf("openai", "");
    expect(withoutTemplate).toContain("the provider \"openai\" received no model");

    expect(validateProviderModelPair(null, null).valido).toBe(false);
  });

  it("the refusal name carries both sides of the pair", () => {
    const reason = reasonOf("openai", "claude-sonnet-5");
    expect(reason).toContain("claude-sonnet-5");
    expect(reason).toContain("anthropic");
    expect(reason).toContain("openai");
  });
});

describe("provider+model pair: what is NOT refused (wrong refusal would shut down the product)", () => {
  it("[c] openrouter serves any manufacturer — the prefix IS the route there", () => {
    expect(validateProviderModelPair("openrouter", "anthropic/claude-sonnet-5").valido).toBe(true);
    expect(validateProviderModelPair("openrouter", "openai/gpt-5-mini").valido).toBe(true);
    expect(validateProviderModelPair("openrouter", "meta-llama/llama-3.3-70b-instruct").valido).toBe(true);
    expect(validateProviderModelPair("openrouter", "claude-sonnet-5").valido).toBe(true);
  });

  it("[c] requesty and custom provider are aggregators for the same reason", () => {
    expect(validateProviderModelPair("requesty", "anthropic/claude-haiku-4-5").valido).toBe(true);
    expect(validateProviderModelPair("custom", "openai/gpt-5-mini").valido).toBe(true);
  });

  it("the id with its own route runs on that provider even with another org", () => {

    expect(validateProviderModelPair("anthropic", "openai/gpt-5-mini").valido).toBe(false);

    expect(validateProviderModelPair("openai", "openai/gpt-5-mini").valido).toBe(true);
  });

  it("each direct provider runs its own ids, with and without prefix", () => {
    expect(validateProviderModelPair("anthropic", "anthropic/claude-haiku-4-5").valido).toBe(true);
    expect(validateProviderModelPair("anthropic", "claude-haiku-4-5").valido).toBe(true);
    expect(validateProviderModelPair("openai", "gpt-5.6-terra").valido).toBe(true);
    expect(validateProviderModelPair("openai", "openai/gpt-5.6-terra").valido).toBe(true);
    expect(validateProviderModelPair("google", "google/gemini-2.5-flash").valido).toBe(true);
    expect(validateProviderModelPair("deepseek", "deepseek-chat").valido).toBe(true);
  });

  it("signature (#1672) runs OpenAI ids and refuses other vendor's", () => {
    expect(validateProviderModelPair("openai-assinatura", "gpt-5").valido).toBe(true);
    expect(validateProviderModelPair("openai-assinatura", "openai/gpt-5").valido).toBe(true);
    expect(validateProviderModelPair("openai-assinatura", "claude-sonnet-5").valido).toBe(false);
  });

  it("family ID that the ruler does not know passes — without proof, does not refuse", () => {


    expect(validateProviderModelPair("openai", "whisper-1").valido).toBe(true);
    expect(validateProviderModelPair("google", "text-embedding-004").valido).toBe(true);
    expect(validateProviderModelPair("openai", "4o-mini-transcribe").valido).toBe(true);
  });

  it("provider that the product does not know passes through — whoever registered it is the one who knows", () => {
    expect(validateProviderModelPair("provedor-que-nao-existe", "claude-sonnet-5").valido).toBe(true);
    expect(validateProviderModelPair("gateway", "anthropic/claude-sonnet-5").valido).toBe(true);
    expect(validateProviderModelPair("proxy-antigo", "qualquer/coisa").valido).toBe(true);
  });
});

describe("ProviderNaturalDoModelo — what the ruler STATES about an id", () => {
  it("known manufacturer prefix", () => {
    expect(nativeModelProvider("anthropic/claude-haiku-4-5")).toBe("anthropic");
    expect(nativeModelProvider("openai/gpt-5-mini")).toBe("openai");
    expect(nativeModelProvider("google/gemini-2.5-flash")).toBe("google");
  });

  it("name BARE by family", () => {
    expect(nativeModelProvider("claude-sonnet-5")).toBe("anthropic");
    expect(nativeModelProvider("gpt-5.6-terra")).toBe("openai");
    expect(nativeModelProvider("deepseek-chat")).toBe("deepseek");
    expect(nativeModelProvider("gemini-2.5-pro")).toBe("google");
  });

  it("without proof, returns null instead of guessing", () => {
    expect(nativeModelProvider("meta-llama/llama-3.3-70b-instruct")).toBeNull();
    expect(nativeModelProvider("whisper-1")).toBeNull();
    expect(nativeModelProvider("")).toBeNull();
  });
});

describe("ParProvedorModeloInvalidoError — the message that arrives on the screen", () => {
  it("loads provider, model, purpose and reason ready", () => {
    const error = new InvalidProviderModelPairError(
      "openai",
      "claude-sonnet-5",
      "o modelo pertence ao provedor anthropic",
      "sentiment_classify",
    );
    expect(error.name).toBe("ParProvedorModeloInvalidoError");
    expect(error.provider).toBe("openai");
    expect(error.model).toBe("claude-sonnet-5");
    expect(error.message).toContain("sentiment_classify");
    expect(error.message).toContain("No call was made.");

    expect(error.message).toContain("AI Agent");
    expect(error.message).toContain("the pair has to be from the same provider");
  });

  it("without a named purpose, the message remains coherent", () => {
    const error = new InvalidProviderModelPairError("openai", "claude-sonnet-5", "motivo aqui");
    expect(error.message).not.toContain("no ponto");
    expect(error.message).toContain("motivo aqui");
  });
});
