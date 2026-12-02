import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  capacidadeEhConhecida,
  modelCapabilities,
} from "@/lib/agent-engine/edge/llm/capabilities";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";

describe("the OpenRouter key arrives in the seam", () => {
  it("llmEdgeConfigFromEnv loads OPENROUTER_API_KEY", () => {
    const cfg = llmEdgeConfigFromEnv({ OPENROUTER_API_KEY: "sk-or-v1-teste" });
    expect(
      cfg.openrouterApiKey,
      "sem isto, a instalação só-OpenRouter não tem chave que o seam aceite e tudo morre com llm_not_configured",
    ).toBe("sk-or-v1-teste");
  });

  it("empty key does not become empty string (same care as the other two)", () => {
    const cfg = llmEdgeConfigFromEnv({ OPENROUTER_API_KEY: "" });
    expect(cfg.openrouterApiKey).toBeUndefined();
  });

  it("the resolver has the fallback branch for openrouter", () => {
    const source = readFileSync("lib/agent-engine/edge/llm/credentials.ts", "utf8");
    expect(source).toMatch(/provider === 'openrouter' && cfg\.openrouterApiKey/);
  });
});

describe("capacity on a router is the MODEL, not the provider", () => {
  it("the instrument distinguishes known providers (positive control)", () => {
    expect(modelCapabilities("anthropic", "claude-sonnet-4-6").image).toBe(true);
    expect(modelCapabilities("provedor-que-nao-existe", "qualquer").image).toBe(false);
  });

  it("openrouter + manufacturer model with vision sees image", () => {
    expect(
      modelCapabilities("openrouter", "openai/gpt-4o").image,
      "o comprovante do cliente virava marcador, e o aviso afirmava que o gpt-4o não enxerga imagens",
    ).toBe(true);
    expect(modelCapabilities("openrouter", "anthropic/claude-sonnet-4-6").image).toBe(true);
  });

  it("openrouter + unknown manufacturer remains conservative", () => {


    expect(modelCapabilities("openrouter", "fabricante-x/modelo-y").image).toBe(false);
  });

  it("'I don't know' is distinguishable from 'I can't'", () => {


    expect(capacidadeEhConhecida("openrouter", "openai/gpt-4o")).toBe(true);
    expect(capacidadeEhConhecida("openrouter", "fabricante-x/modelo-y")).toBe(false);
    expect(capacidadeEhConhecida("anthropic", "claude-sonnet-4-6")).toBe(true);
  });

  it("embedding/tts remain lowered even in a capable manufacturer", () => {
    expect(modelCapabilities("openrouter", "openai/text-embedding-3-small").image).toBe(false);
  });
});

describe("the boot prompt reads the same ruler as the run", () => {
  it("OPENROUTER_API_KEY counts as configured AI key", () => {
    const source = readFileSync("lib/env.ts", "utf8");
    const condition = /if \(\s*!env\.AI_GATEWAY_API_KEY\s*&&\s*!env\.ANTHROPIC_API_KEY([^)]*)\)/.exec(source);
    expect(condition, "não achei o aviso de chave de IA no lib/env.ts — instrumento cego").not.toBeNull();
    expect(
      condition?.[1],
      "o boot avisa que a IA está muda numa instalação só-OpenRouter, em que ela não está",
    ).toContain("OPENROUTER_API_KEY");
  });
});

describe("the media worker obeys the panel", () => {
  it("reads the image_view binding before resolving the model", () => {
    const source = readFileSync("workers/media-derive-worker.ts", "utf8");
    expect(source).toMatch(/lerBindingDoPonto\(\s*admin,\s*row\.organization_id,\s*"visao_de_imagem"\s*\)/);
    expect(source).toContain("ai_purpose_bindings");
  });

  it("the OpenRouter key is passed to the derivation seam", () => {
    const source = readFileSync("workers/media-derive-worker.ts", "utf8");
    expect(source).toMatch(/openrouterApiKey: process\.env\.OPENROUTER_API_KEY/);
  });
});

describe("the installer writes the chosen provider to the database", () => {
  it("install.sh updates settings.llm.provider when not anthropic", () => {


    const source = readFileSync("hostgator-setup-kit/install.sh", "utf8");
    expect(source).toMatch(/jsonb_set\(\s*\n?\s*coalesce\(settings, '\{\}'::jsonb\), '\{llm,provider\}'/);
    expect(source).toContain("${AI_PROVIDER}");
  });

  it("bootstrap-owner does the same (it's the e2e and doc path)", () => {
    const source = readFileSync("scripts/bootstrap-owner.ts", "utf8");
    expect(source).toContain("aplicarProvedorEscolhido");
    expect(source).toMatch(/process\.env\.AI_PROVIDER/);
  });

  it("and both record the MODEL of the chosen provider, not just the provider", () => {
    const bootstrap = readFileSync("scripts/bootstrap-owner.ts", "utf8");
    expect(bootstrap).toMatch(/escolherModeloNoCatalogo\(admin, escolhido\)/);
    expect(bootstrap).toMatch(/default_model: modelo/);
    const installer = readFileSync("hostgator-setup-kit/install.sh", "utf8");
    expect(installer).toMatch(/'\{llm,default_model\}'/);
  });
});
