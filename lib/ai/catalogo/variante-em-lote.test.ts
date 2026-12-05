import { describe, expect, it } from "vitest";

import { isBatchVariant } from "./variante-em-lote";

describe("ehVarianteEmLote — o id que o endpoint de chat recusa", () => {
  it("reconhece o sufixo :batch", () => {
    expect(isBatchVariant("openai/gpt-6-luna:batch")).toBe(true);
    expect(isBatchVariant("deepseek/deepseek-v4.1-flash:batch")).toBe(true);
  });

  it("ignora caixa e espaço nas pontas", () => {
    expect(isBatchVariant("  openai/gpt-6-luna:BATCH ")).toBe(true);
  });

  it("não confunde o modelo de chat da mesma família", () => {
    expect(isBatchVariant("openai/gpt-6-luna")).toBe(false);
    expect(isBatchVariant("deepseek/deepseek-v4.1-flash")).toBe(false);
  });

  it("só vale no FIM do id — 'batch' no meio do nome é outro modelo", () => {
    expect(isBatchVariant("acme/batch-chat-1")).toBe(false);
    expect(isBatchVariant("acme/modelo:batch-extra")).toBe(false);
  });

  it("outros sufixos da OpenRouter continuam valendo", () => {
    expect(isBatchVariant("meta-llama/llama-3.1-8b-instruct:free")).toBe(false);
    expect(isBatchVariant("openai/gpt-6-luna-pro")).toBe(false);
  });

  it("vazio e ausente não são lote", () => {
    expect(isBatchVariant("")).toBe(false);
    expect(isBatchVariant(null)).toBe(false);
    expect(isBatchVariant(undefined)).toBe(false);
  });
});
