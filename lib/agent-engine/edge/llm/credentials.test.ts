import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: () => Buffer.from(""),
  decryptKey: () => "chave-byok-da-org",
}));

import {
  llmEdgeConfigFromEnv,
  resolveOrgLlmConfig,
  LlmNotConfiguredError,
  type LlmEdgeConfig,
} from "./credentials";


function poolFake(settingsLlm: unknown, credentials: unknown[]) {
  let n = 0;
  return {
    query: async () => {
      n += 1;
      return n === 1 ? { rows: [{ llm: settingsLlm }] } : { rows: credentials };
    },
  } as never;
}

const WITHOUT_BYOK: unknown[] = [];

describe("resolveOrgLlmConfig — platform key per provider", () => {
  it("uses the environment OpenAI key when the org has no BYOK", async () => {
    const cfg: LlmEdgeConfig = { anthropicApiKey: "sk-ant-plataforma", openaiApiKey: "sk-proj-plataforma" };
    const out = await resolveOrgLlmConfig(
      poolFake({ provider: "anthropic", default_model: "claude-sonnet-4-6" }, WITHOUT_BYOK),
      cfg,
      "org-1",
      { provider: "openai" },
    );
    expect(out.provider).toBe("openai");
    expect(out.apiKey).toBe("sk-proj-plataforma");
  });

  it("keeps the environment Anthropic key (existing behavior)", async () => {
    const out = await resolveOrgLlmConfig(
      poolFake({ provider: "anthropic", default_model: "claude-sonnet-4-6" }, WITHOUT_BYOK),
      { anthropicApiKey: "sk-ant-plataforma" },
      "org-1",
    );
    expect(out.apiKey).toBe("sk-ant-plataforma");
  });

  it("the org BYOK credential overrides the environment key", async () => {
    const out = await resolveOrgLlmConfig(
      poolFake({ provider: "openai", default_model: "gpt-4o" }, [
        { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" },
      ]),
      { openaiApiKey: "sk-proj-plataforma" },
      "org-1",
    );
    expect(out.apiKey).toBe("chave-byok-da-org");
  });

  it("without BYOK or a platform key, fails instead of inventing", async () => {
    await expect(
      resolveOrgLlmConfig(poolFake({ provider: "openai" }, WITHOUT_BYOK), {}, "org-1"),
    ).rejects.toBeInstanceOf(LlmNotConfiguredError);
  });
});

describe("resolveOrgLlmConfig — key origin follows the level", () => {
  it("organization credential → credencial_da_organizacao", async () => {
    const out = await resolveOrgLlmConfig(
      poolFake({ provider: "openrouter", default_model: "x" }, [
        { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" },
      ]),
      { openrouterApiKey: "sk-or-plataforma" },
      "org-1",
    );
    expect(out.apiKey).toBe("chave-byok-da-org");
    expect(out.origemDaChave).toBe("credencial_da_organizacao");
  });

  it.each([
    ["anthropic", { anthropicApiKey: "sk-ant-plataforma" }],
    ["openai", { openaiApiKey: "sk-proj-plataforma" }],
    ["openrouter", { openrouterApiKey: "sk-or-plataforma" }],
  ] as const)("without an org credential, the environment %s key → chave_da_instalacao", async (provider, cfg) => {
    const out = await resolveOrgLlmConfig(poolFake({ provider }, WITHOUT_BYOK), cfg, "org-1");
    expect(out.origemDaChave).toBe("chave_da_instalacao");
  });

  it("a CHOSEN revoked credential falls back to the environment; the label identifies the installation key", async () => {
    const out = await resolveOrgLlmConfig(
      poolFake({ provider: "openrouter" }, WITHOUT_BYOK),
      { openrouterApiKey: "sk-or-plataforma" },
      "org-1",
      { provider: "openrouter", credentialId: "cred-revogada" },
    );
    expect(out.apiKey).toBe("sk-or-plataforma");
    expect(out.origemDaChave).toBe("chave_da_instalacao");
  });
});

describe("llmEdgeConfigFromEnv — environment configuration reaches the turn", () => {
  it("carries the OpenAI key, not just the Anthropic key", () => {
    const cfg = llmEdgeConfigFromEnv({
      ANTHROPIC_API_KEY: "sk-ant-x",
      OPENAI_API_KEY: "sk-proj-y",
    });
    expect(cfg.anthropicApiKey).toBe("sk-ant-x");
    expect(cfg.openaiApiKey).toBe("sk-proj-y");
  });

  it("an absent key stays absent: an empty string is not a credential", () => {
    const cfg = llmEdgeConfigFromEnv({ ANTHROPIC_API_KEY: "sk-ant-x", OPENAI_API_KEY: "" });
    expect(cfg).not.toHaveProperty("openaiApiKey");
  });

  it("only OpenAI configured: configuration remains usable without Anthropic", () => {
    const cfg = llmEdgeConfigFromEnv({ OPENAI_API_KEY: "sk-proj-y" });
    expect(cfg).not.toHaveProperty("anthropicApiKey");
    expect(cfg.openaiApiKey).toBe("sk-proj-y");
  });

  it("the full path: an environment key resolves an OpenAI model in an org without BYOK", async () => {
    const cfg = llmEdgeConfigFromEnv({ OPENAI_API_KEY: "sk-proj-do-env" });
    const out = await resolveOrgLlmConfig(
      poolFake({ provider: "openai", default_model: "gpt-5-mini" }, WITHOUT_BYOK),
      cfg,
      "org1",
    );
    expect(out.apiKey).toBe("sk-proj-do-env");
  });
});
