import { describe, expect, it } from "vitest";

import {
  precoParaCentavosPorMilhao,
  traduzirCatalogo,
  traduzirModelo,
  type ModeloDaOpenRouter,
} from "@/lib/ai/catalogo/openrouter";


const OPUS_5_FAST: ModeloDaOpenRouter = {
  id: "anthropic/claude-opus-5-fast",
  name: "Claude Opus 5 (Fast)",
  description:
    "Fast-mode variant of [Opus 5](/anthropic/claude-opus-5) - identical capabilities with higher output speed at 2x pricing relative to regular Opus 5.\n\nLearn more in Anthropic's docs: https://platform.claude.com/docs",
  context_length: 1_000_000,
  architecture: { input_modalities: ["text", "image", "file"] },
  pricing: { prompt: "0.00001", completion: "0.00005" },
  supported_parameters: ["max_tokens", "tools", "tool_choice", "reasoning"],
};

describe("price → cents per million tokens", () => {
  it("converts the real case of Opus 5 Fast", () => {

    expect(precoParaCentavosPorMilhao("0.00001")).toBe(1000);
    expect(precoParaCentavosPorMilhao("0.00005")).toBe(5000);
  });

  it("rounds UP, never down", () => {


    expect(precoParaCentavosPorMilhao("0.000000001")).toBe(1);
    expect(precoParaCentavosPorMilhao("0.0000000001")).toBe(1);
  });

  it("distinguishes FREE from UNKNOWN", () => {
    expect(precoParaCentavosPorMilhao("0")).toBe(0);
    expect(precoParaCentavosPorMilhao(null)).toBeNull();
    expect(precoParaCentavosPorMilhao(undefined)).toBeNull();
    expect(precoParaCentavosPorMilhao("")).toBeNull();
    expect(precoParaCentavosPorMilhao("grátis")).toBeNull();
    expect(precoParaCentavosPorMilhao("-1")).toBeNull();
  });
});

describe("translation of a model", () => {
  it("translates the entire real case", () => {
    const row = traduzirModelo(OPUS_5_FAST);
    expect(row).toMatchObject({
      provider: "openrouter",
      model_id: "anthropic/claude-opus-5-fast",
      display_name: "Claude Opus 5 (Fast)",
      context_window: 1_000_000,
      input_price_per_million_cents: 1000,
      output_price_per_million_cents: 5000,
      supports_tools: true,
      supports_vision: true,
      source: "openrouter",
    });
  });

  it("supports_tools comes from supported_parameters, not the model name", () => {
    const withoutTools = traduzirModelo({ ...OPUS_5_FAST, supported_parameters: ["max_tokens"] });
    expect(withoutTools?.supports_tools).toBe(false);
    const withoutField = traduzirModelo({ ...OPUS_5_FAST, supported_parameters: null });
    expect(withoutField?.supports_tools).toBe(false);
  });

  it("supports_vision comes from INPUT modalities", () => {
    const onlyText = traduzirModelo({
      ...OPUS_5_FAST,
      architecture: { input_modalities: ["text"] },
    });
    expect(onlyText?.supports_vision).toBe(false);
    expect(traduzirModelo({ ...OPUS_5_FAST, architecture: null })?.supports_vision).toBe(false);
  });

  it("without a name, the id becomes the label — blank line on the screen is worse", () => {
    const withoutName = traduzirModelo({ ...OPUS_5_FAST, name: null });
    expect(withoutName?.display_name).toBe("anthropic/claude-opus-5-fast");
  });

  it("discard input without id", () => {
    expect(traduzirModelo({ ...OPUS_5_FAST, id: "" })).toBeNull();
    expect(traduzirModelo({ ...OPUS_5_FAST, id: "   " })).toBeNull();
  });

  it("the description is shortened and loses markdown", () => {
    const row = traduzirModelo(OPUS_5_FAST);
    expect(row?.description).not.toContain("[");
    expect(row?.description).not.toContain("](");
    expect(row?.description!.length).toBeLessThanOrEqual(301);
    expect(row?.description).toContain("Opus 5");
  });
});

describe("translation of the entire catalog", () => {
  it("remove duplicate id from source", () => {
    const catalog = traduzirCatalogo([
      OPUS_5_FAST,
      { ...OPUS_5_FAST, name: "Versão mais recente" },
    ]);
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.display_name).toBe("Versão mais recente");
  });

  it("Discard the unusable ones without destroying the good ones", () => {


    const catalog = traduzirCatalogo([
      OPUS_5_FAST,
      { id: "" },
      { id: "meta-llama/llama-3.3-70b-instruct", supported_parameters: ["tools"] },
    ]);
    expect(catalog.map((l) => l.model_id).sort()).toEqual([
      "anthropic/claude-opus-5-fast",
      "meta-llama/llama-3.3-70b-instruct",
    ]);
  });

  it("empty catalog returns empty list, without overflow", () => {
    expect(traduzirCatalogo([])).toEqual([]);
  });

  it("model without any price enters with null, not with zero", () => {
    const [row] = traduzirCatalogo([{ id: "x/y", pricing: null }]);
    expect(row?.input_price_per_million_cents).toBeNull();
    expect(row?.output_price_per_million_cents).toBeNull();
  });
});
