import { beforeEach, describe, expect, it, vi } from "vitest";



vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import {
  guardarCredencial,
  guardarCredencialDoLogin,
  rotacionarCredencial,
} from "@/lib/ai/credenciais/guardar";
import {
  guardarLoginCodex,
  lerLoginCodex,
  renovarComTravaDeBanco,
} from "@/lib/ai/credenciais/login-codex";
import { audit } from "@/lib/audit";
import { CredentialUnavailableError, loadCredential } from "@/lib/ai/credentials";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { validateProviderKey } from "@/lib/ai/provider-validators";
import type { TokensDoCodex } from "@/lib/ai/pontos/pkce-da-assinatura";

import { FakeSupabase } from "./helpers/fake-ai-credentials";

const state = vi.hoisted(() => ({ fake: null as unknown, modulo: true }));
const org = "11111111-1111-4111-8111-111111111111";
const user = "33333333-3333-4333-8333-333333333333";
const credId = "22222222-2222-4222-8222-222222222222";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => state.fake,
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/provider-validators", () => ({
  validateProviderKey: vi.fn(async () => ({ ok: true, models: ["codex-mini"] })),
}));
vi.mock("@/lib/instalacao/modulos", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  moduloLigado: vi.fn(async () => state.modulo),
}));

function admin() {
  return new FakeSupabase();
}
const tokens: TokensDoCodex = {
  access_token: "at-1234567890",
  refresh_token: "rt-9876543210",
  client_id: "siwc-client-test",
  scopes: ["chatgpt.tokens.use.direct"],
  expires_at: null,
};

beforeEach(() => {
  state.modulo = true;
  vi.mocked(validateProviderKey).mockClear();
});

describe("record the company account (items 3 and 4)", () => {
  it("the recording is born with validated_at and the last4 is the access_token", async () => {
    const fake = admin();
    const r = await guardarCredencialDoLogin({
      admin: fake as never,
      orgId: org,
      userId: user,
      label: "Assinatura do Codex (ChatGPT)",
      apiKey: JSON.stringify(tokens),
    });
    expect(r.ok).toBe(true);
    expect(fake.linha!.provider).toBe(PROVEDOR_POR_ASSINATURA);
    const row = fake.linha!;
    expect(typeof row.validated_at).toBe("string");
    expect(row.validated_at).not.toBeNull();
    expect(row.api_key_last4).toBe("7890");


    expect(validateProviderKey).not.toHaveBeenCalled();

    expect(String(row.api_key_encrypted)).not.toContain("rt-9876543210");
  });

  it("the generic registration refuses the signature and does not record anything", async () => {
    const fake = admin();
    const r = await guardarCredencial({
      admin: fake as never,
      orgId: org,
      userId: user,
      provider: PROVEDOR_POR_ASSINATURA,
      label: "colada",
      apiKey: "sk-texto-colado-qualquer",
    });
    expect(r).toEqual({ ok: false, motivo: "assinatura_so_pelo_login" });
    expect(fake.linha).toBeNull();
  });

  it("the generic registration continues to record other providers, without a validated mark", async () => {
    const fake = admin();
    const r = await guardarCredencial({
      admin: fake as never,
      orgId: org,
      userId: user,
      provider: "openai",
      label: "chave da openai",
      apiKey: "sk-chave-da-openai-1234",
    });
    expect(r.ok).toBe(true);
    expect(fake.linha!.provider).toBe("openai");
    expect(fake.linha!.validated_at ?? null).toBeNull();
  });

  it("rotating the token pair CONFIRMS login instead of clearing validated_at", async () => {
    const fake = admin();
    fake.linha = {
      id: credId,
      organization_id: org,
      provider: PROVEDOR_POR_ASSINATURA,
      label: "Assinatura do Codex (ChatGPT)",
      is_active: true,
      updated_at: new Date(Date.now() - 60_000).toISOString(),
    };
    const r = await rotacionarCredencial({
      admin: fake as never,
      orgId: org,
      userId: user,
      credentialId: credId,
      provider: PROVEDOR_POR_ASSINATURA,
      apiKey: JSON.stringify({ ...tokens, access_token: "at-novo" }),
    });
    expect(r.ok).toBe(true);
    expect(typeof fake.linha!.validated_at).toBe("string");
    expect(validateProviderKey).not.toHaveBeenCalled();
  });

  it("reconnecting (may be another account) resets the model list", async () => {
    const fake = admin();
    fake.linha = {
      id: credId,
      organization_id: org,
      provider: PROVEDOR_POR_ASSINATURA,
      label: "Assinatura do Codex (ChatGPT)",
      is_active: true,
      models_available: ["gpt-da-conta-antiga"],
      updated_at: new Date(Date.now() - 60_000).toISOString(),
    };
    const r = await rotacionarCredencial({
      admin: fake as never,
      orgId: org,
      userId: user,
      credentialId: credId,
      provider: PROVEDOR_POR_ASSINATURA,
      apiKey: JSON.stringify({ ...tokens, access_token: "at-outra-conta" }),
    });
    expect(r.ok).toBe(true);
    expect(fake.linha!.models_available).toBeNull();
  });

  it("with the installation module turned off, nothing is recorded", async () => {
    state.modulo = false;
    const fake = admin();
    const r = await guardarLoginCodex({ admin: fake as never, orgId: org, userId: user, tokens });
    expect(r).toEqual({ ok: false, motivo: "modulo_desligado" });
    expect(fake.linha).toBeNull();
  });
});

describe("no generic reader uses the tokens' JSON as a key (item 9)", () => {
  it("loadCredential refuses login line with not_found", async () => {
    const fake = admin();
    fake.linha = {
      id: credId,
      organization_id: org,
      provider: PROVEDOR_POR_ASSINATURA,
      label: "Assinatura do Codex (ChatGPT)",
      is_active: true,
      validated_at: new Date().toISOString(),
      api_key_encrypted: bufToBytea(encryptKey(JSON.stringify(tokens)).ciphertext),
      api_key_iv: bufToBytea(encryptKey(JSON.stringify(tokens)).iv),
      api_key_tag: bufToBytea(encryptKey(JSON.stringify(tokens)).tag),
    };
    state.fake = fake;
    await expect(loadCredential(credId, org)).rejects.toBeInstanceOf(CredentialUnavailableError);
    await expect(loadCredential(credId, org)).rejects.toMatchObject({ reason: "not_found" });
  });

  it("resolveOrgLlmConfig filters the provider in BOTH paths, including by credentialId", async () => {
    const sqls: string[] = [];
    const db = {
      query: async (sql: string) => {
        sqls.push(sql);
        if (sql.includes("from organizations")) {
          return {
            rows: [
              {
                llm: { provider: "openai", default_model: null, params: {}, enabled_models: [] },
                teto: null,
                modo: null,
                efetivo_em: null,
                limiar_pct: null,
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const cfg = {
      openaiApiKey: "sk-plataforma",
      cacheTtl: "1h",
      deepseekThinking: "provider",
      budgetEnforcement: "on",
    } as never;

    await resolveOrgLlmConfig(db as never, cfg, org);
    await resolveOrgLlmConfig(db as never, cfg, org, { credentialId: credId });

    const ofCredentials = sqls.filter((s) => s.includes("ai_provider_credentials"));
    expect(ofCredentials.length).toBe(2);
    for (const sql of ofCredentials) {
      expect(sql).toContain(`provider <> '${PROVEDOR_POR_ASSINATURA}'`);
    }

    expect(sqls.filter((s) => s.includes("ai_budgets"))).toHaveLength(2);
  });
});

describe("the renewal lock is ON THE BANK (item 8)", () => {
  function rowEncrypted() {
    const c = encryptKey(JSON.stringify(tokens));
    return {
      id: credId,
      organization_id: org,
      provider: PROVEDOR_POR_ASSINATURA,
      label: "Assinatura do Codex (ChatGPT)",
      is_active: true,
      validated_at: new Date().toISOString(),
      api_key_encrypted: bufToBytea(c.ciphertext),
      api_key_iv: bufToBytea(c.iv),
      api_key_tag: bufToBytea(c.tag),
      updated_at: new Date(Date.now() - 60_000).toISOString(),
    };
  }

  it("two processes at the same time: ONE just calls the provider, the other waits", async () => {
    const fake = admin();
    fake.linha = rowEncrypted();
    let calls = 0;
    const renew = async (current: TokensDoCodex): Promise<TokensDoCodex> => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return { ...current, access_token: "at-rotacionado", refresh_token: "rt-rotacionado" };
    };

    const [a, b] = await Promise.all([
      renovarComTravaDeBanco({ admin: fake as never, orgId: org, credentialId: credId, userId: null, renovar: renew }),
      renovarComTravaDeBanco({ admin: fake as never, orgId: org, credentialId: credId, userId: null, renovar: renew }),
    ]);

    expect(calls).toBe(1);
    expect([a, b].filter((r) => r.ok)).toHaveLength(1);
    expect([a, b].filter((r) => !r.ok && r.motivo === "em_curso")).toHaveLength(1);

    const row = fake.linha!;
    expect(String(row.api_key_encrypted)).not.toContain("rt-9876543210");
  });

  it("with the module turned off, the renewal doesn’t even move", async () => {
    state.modulo = false;
    const fake = admin();
    fake.linha = rowEncrypted();
    let calls = 0;
    const r = await renovarComTravaDeBanco({
      admin: fake as never,
      orgId: org,
      credentialId: credId,
      userId: null,
      renovar: async (current) => {
        calls += 1;
        return current;
      },
    });
    expect(r).toEqual({ ok: false, motivo: "modulo_desligado" });
    expect(calls).toBe(0);
    expect(fake.linha!.updated_at).toBe(new Date(fake.linha!.updated_at as string).toISOString());
  });

  it("the audit takes those who asked; automatic renewal takes null, never a text", async () => {


    for (const userId of [user, null]) {
      vi.mocked(audit).mockClear();
      const fake = admin();
      fake.linha = rowEncrypted();
      const r = await renovarComTravaDeBanco({
        admin: fake as never,
        orgId: org,
        credentialId: credId,
        userId,
        renovar: async (current) => ({ ...current, access_token: "at-novo" }),
      });
      expect(r.ok).toBe(true);
      expect(vi.mocked(audit).mock.calls.map(([e]) => e.actorUserId)).toEqual([userId]);
    }
  });

  it("auto-renew keeps the account's model list (otherwise every Post gives model_not_found)", async () => {
    const fake = admin();
    fake.linha = { ...rowEncrypted(), models_available: ["gpt-6-luna", "gpt-6"] };
    const r = await renovarComTravaDeBanco({
      admin: fake as never,
      orgId: org,
      credentialId: credId,
      userId: null,
      renovar: async (current) => ({ ...current, access_token: "at-renovado" }),
    });
    expect(r.ok).toBe(true);
    expect(fake.linha!.models_available).toEqual(["gpt-6-luna", "gpt-6"]);
    expect(typeof fake.linha!.validated_at).toBe("string");
  });
});

describe("readLoginCodex: the disconnected module stops reading", () => {
  function rowValidates() {
    const c = encryptKey(JSON.stringify(tokens));
    return {
      id: credId,
      organization_id: org,
      provider: PROVEDOR_POR_ASSINATURA,
      is_active: true,
      validated_at: new Date().toISOString(),
      api_key_encrypted: bufToBytea(c.ciphertext),
      api_key_iv: bufToBytea(c.iv),
      api_key_tag: bufToBytea(c.tag),
    };
  }

  it("on, returns the recorded pair (control: the line is readable)", async () => {
    const fake = admin();
    fake.linha = rowValidates();
    expect(await lerLoginCodex({ admin: fake as never, orgId: org })).toEqual(tokens);
  });

  it("off, returns null with the SAME line in the bank", async () => {
    state.modulo = false;
    const fake = admin();
    fake.linha = rowValidates();
    expect(await lerLoginCodex({ admin: fake as never, orgId: org })).toBeNull();
  });
});
