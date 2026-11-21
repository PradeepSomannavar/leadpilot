import { describe, expect, it } from "vitest";

import {
  precoParaCentavosPorMilhao,
  traduzirCatalogo,
  traduzirModelo,
  type ModeloDaOpenRouter,
} from "@/lib/ai/catalogo/openrouter";

/** Recorte fiel de `GET https://openrouter.ai/api/v1/models` (2026-08-07). */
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

describe("preço → centavos por milhão de tokens", () => {
  it("converte o caso real do Opus 5 Fast", () => {
    // 0,00001 dólar/token × 1.000.000 tokens = 10 dólares = 1000 centavos.
    expect(precoParaCentavosPorMilhao("0.00001")).toBe(1000);
    expect(precoParaCentavosPorMilhao("0.00005")).toBe(5000);
  });

  it("arredonda para CIMA, nunca para baixo", () => {
    // Um teto de orçamento alimentado por preço subestimado é um teto que não
    // segura. O pior caso do arredondamento para cima é avisar um pouco antes.
    expect(precoParaCentavosPorMilhao("0.000000001")).toBe(1);
    expect(precoParaCentavosPorMilhao("0.0000000001")).toBe(1);
  });

  it("distingue GRATUITO de DESCONHECIDO", () => {
    expect(precoParaCentavosPorMilhao("0")).toBe(0);
    expect(precoParaCentavosPorMilhao(null)).toBeNull();
    expect(precoParaCentavosPorMilhao(undefined)).toBeNull();
    expect(precoParaCentavosPorMilhao("")).toBeNull();
    expect(precoParaCentavosPorMilhao("grátis")).toBeNull();
    expect(precoParaCentavosPorMilhao("-1")).toBeNull();
  });
});

describe("tradução de um modelo", () => {
  it("traduz o caso real inteiro", () => {
    const linha = traduzirModelo(OPUS_5_FAST);
    expect(linha).toMatchObject({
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

  it("supports_tools vem de supported_parameters, não do nome do modelo", () => {
    const semTools = traduzirModelo({ ...OPUS_5_FAST, supported_parameters: ["max_tokens"] });
    expect(semTools?.supports_tools).toBe(false);
    const semCampo = traduzirModelo({ ...OPUS_5_FAST, supported_parameters: null });
    expect(semCampo?.supports_tools).toBe(false);
  });

  it("supports_vision vem das modalidades de ENTRADA", () => {
    const soTexto = traduzirModelo({
      ...OPUS_5_FAST,
      architecture: { input_modalities: ["text"] },
    });
    expect(soTexto?.supports_vision).toBe(false);
    expect(traduzirModelo({ ...OPUS_5_FAST, architecture: null })?.supports_vision).toBe(false);
  });

  it("sem nome, o id vira o rótulo — linha em branco na tela é pior", () => {
    const semNome = traduzirModelo({ ...OPUS_5_FAST, name: null });
    expect(semNome?.display_name).toBe("anthropic/claude-opus-5-fast");
  });

  it("descarta entrada sem id", () => {
    expect(traduzirModelo({ ...OPUS_5_FAST, id: "" })).toBeNull();
    expect(traduzirModelo({ ...OPUS_5_FAST, id: "   " })).toBeNull();
  });

  it("a descrição é encurtada e perde o markdown", () => {
    const linha = traduzirModelo(OPUS_5_FAST);
    expect(linha?.description).not.toContain("[");
    expect(linha?.description).not.toContain("](");
    expect(linha?.description!.length).toBeLessThanOrEqual(301);
    expect(linha?.description).toContain("Opus 5");
  });
});

describe("tradução do catálogo inteiro", () => {
  it("remove id duplicado da origem", () => {
    const catalogo = traduzirCatalogo([
      OPUS_5_FAST,
      { ...OPUS_5_FAST, name: "Versão mais recente" },
    ]);
    expect(catalogo).toHaveLength(1);
    expect(catalogo[0]?.display_name).toBe("Versão mais recente");
  });

  it("descarta as inutilizáveis sem derrubar as boas", () => {
    // Uma entrada quebrada não pode custar o catálogo inteiro — seria trocar
    // "catálogo desatualizado" por "catálogo vazio".
    const catalogo = traduzirCatalogo([
      OPUS_5_FAST,
      { id: "" },
      { id: "meta-llama/llama-3.3-70b-instruct", supported_parameters: ["tools"] },
    ]);
    expect(catalogo.map((l) => l.model_id).sort()).toEqual([
      "anthropic/claude-opus-5-fast",
      "meta-llama/llama-3.3-70b-instruct",
    ]);
  });

  it("catálogo vazio devolve lista vazia, sem estourar", () => {
    expect(traduzirCatalogo([])).toEqual([]);
  });

  it("modelo sem preço nenhum entra com null, não com zero", () => {
    const [linha] = traduzirCatalogo([{ id: "x/y", pricing: null }]);
    expect(linha?.input_price_per_million_cents).toBeNull();
    expect(linha?.output_price_per_million_cents).toBeNull();
  });
});
