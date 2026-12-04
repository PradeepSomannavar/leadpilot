import { beforeEach, describe, expect, it, vi } from "vitest";

const bindings = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));
const credentials = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));
const organization = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));

const installationEnv = vi.hoisted(() => ({}) as Record<string, string>);
const storedItems = vi.hoisted(() => ({ llm_calls: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "llm_calls") {
        return {
          insert: (row: Record<string, unknown>) => {
            storedItems.llm_calls.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      const target =
        table === "ai_purpose_bindings" ? bindings : table === "organizations" ? organization : credentials;
      const chain = {
        select: () => chain,
        eq: () => chain,
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve({ data: target.linha, error: null }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/env", () => ({
  get env() {
    return installationEnv;
  },
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  decryptKey: () => "chave-decifrada-da-organizacao",
  byteaToBuffer: (v: unknown) => v,
}));

const { logInvocation, providerDoModelo: modelProvider, provedorDaChamada: callProvider } = await import(
  "@/lib/ai/log-invocation"
);
const { registrarChamadaDeIa: recordAiCall } = await import("@/lib/ai/usage/registrar-chamada");
const { resolverModeloDoPonto: resolvePointModel } = await import("@/lib/ai/gateway-binding");
const { createAdminClient } = await import("@/lib/supabase/admin");

const ORG = "11111111-1111-4111-8111-111111111111";
const CREDENTIAL = "22222222-2222-4222-8222-222222222222";

const GROQ_MODEL = "qwen/qwen3.8-27b";
const OPENROUTER_MODEL = "meta-llama/llama-3.3-70b-instruct";


async function drain(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

async function withBinding(
  purpose: string,
  provider: string,
  modelId: string,
): Promise<Awaited<ReturnType<typeof resolvePointModel>>> {
  bindings.linha = {
    provider,
    credential_id: CREDENTIAL,
    model_id: modelId,
    base_url: "https://api.groq.com/openai/v1",
  };
  credentials.linha = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };
  return resolvePointModel(purpose, ORG, "anthropic/claude-haiku-4-5");
}

beforeEach(() => {
  bindings.linha = null;
  credentials.linha = null;
  organization.linha = null;
  for (const k of Object.keys(installationEnv)) delete installationEnv[k];
  storedItems.llm_calls.length = 0;
});

describe("the effective binding provider overrides slash inference (#3098)", () => {
  it("custom binding with a slashed model id records custom, not openrouter", async () => {
    const resolved = await withBinding("sentiment_classify", "custom", GROQ_MODEL);


    expect(resolved?.origem, "o binding do painel não atendeu o ponto").toBe("binding");
    expect(resolved?.modelId).toBe(GROQ_MODEL);
    expect(resolved?.provider, "a resolução não diz de quem é o endereço").toBe("custom");


    expect(modelProvider(GROQ_MODEL)).toBe("openrouter");

    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "sentiment_classify",
      provider: resolved!.provider,
      model: resolved!.modelId,
      prompt_tokens: 120,
      completion_tokens: 14,
      latency_ms: 380,
      cost_cents: 0,
      finish_reason: null,
    });
    await drain();

    expect(storedItems.llm_calls).toHaveLength(1);
    expect(storedItems.llm_calls[0]).toMatchObject({
      purpose: "sentiment_classify",
      provider: "custom",
      model: GROQ_MODEL,
      status: "ok",
    });
  });

  it("openrouter binding still records openrouter (no regression for OpenRouter users)", async () => {
    const resolved = await withBinding("bot_respond", "openrouter", OPENROUTER_MODEL);

    expect(resolved?.origem).toBe("binding");
    expect(resolved?.provider).toBe("openrouter");

    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "bot_respond",
      provider: resolved!.provider,
      model: resolved!.modelId,
      prompt_tokens: 900,
      completion_tokens: 120,
      latency_ms: 1400,
      cost_cents: 4,
      finish_reason: "stop",
    });
    await drain();

    expect(storedItems.llm_calls[0]).toMatchObject({
      purpose: "bot_respond",
      provider: "openrouter",
      model: OPENROUTER_MODEL,
    });
  });

  it("without a reported provider, slash inference REMAINS (compatibility control)", async () => {
    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "triage_classify",
      model: OPENROUTER_MODEL,
      prompt_tokens: 30,
      completion_tokens: 3,
      latency_ms: 210,
      cost_cents: null,
      finish_reason: null,
    });
    await drain();

    expect(storedItems.llm_calls[0]).toMatchObject({
      provider: "openrouter",
      model: OPENROUTER_MODEL,
    });
    expect(callProvider(undefined, OPENROUTER_MODEL)).toBe("openrouter");
    expect(callProvider(null, OPENROUTER_MODEL)).toBe("openrouter");
    expect(callProvider("   ", OPENROUTER_MODEL)).toBe("openrouter");
    expect(callProvider(undefined, "modelo-sem-fabricante")).toBe("desconhecido");

    expect(callProvider("custom", GROQ_MODEL)).toBe("custom");
  });

  it("the image-vision point binding also records the effective provider", async () => {
    const resolved = await withBinding("visao_de_imagem", "custom", GROQ_MODEL);

    expect(resolved?.origem, "o binding do painel não atendeu a visão").toBe("binding");
    expect(resolved?.provider).toBe("custom");

    await recordAiCall(createAdminClient(), {
      organization_id: ORG,
      agent_id: null,
      contact_id: null,
      purpose: "visao_de_imagem",
      provider: resolved!.provider,
      model: resolved!.modelId,
      input_tokens: 812,
      output_tokens: 48,
      cost_cents: 1,
      latency_ms: 900,
      erro: null,
    });

    expect(storedItems.llm_calls[0]).toMatchObject({
      purpose: "visao_de_imagem",
      provider: "custom",
      model: GROQ_MODEL,
      status: "ok",
    });
  });

  it("without binding or org credentials, the installation key serves; configured provider is NOT recorded", async () => {
    organization.linha = { settings: { llm: { provider: "openrouter" } } };
    credentials.linha = null;
    installationEnv.ANTHROPIC_API_KEY = "sk-ant-da-instalacao";

    const resolved = await resolvePointModel("bot_respond", ORG, "anthropic/claude-sonnet-4-6");

    expect(resolved?.origem, "a chave da instalação não atendeu o ponto").toBe("padrao");

    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "bot_respond",
      provider: resolved!.provider,
      model: resolved!.modelId,
      prompt_tokens: 900,
      completion_tokens: 120,
      latency_ms: 1400,
      cost_cents: 4,
      finish_reason: "stop",
    });
    await drain();

    expect(storedItems.llm_calls[0]).toMatchObject({
      purpose: "bot_respond",
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-6",
    });
  });
});
