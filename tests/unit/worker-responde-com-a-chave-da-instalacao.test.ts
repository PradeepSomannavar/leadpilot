import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

const state = vi.hoisted(() => ({
  binding: null as Record<string, unknown> | null,
  credencial: null as Record<string, unknown> | null,
  settings: null as unknown,

  catalogo: null as Record<string, unknown> | null,
  leiturasDeOrganizacao: 0,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "organizations") state.leiturasDeOrganizacao += 1;
      const chain = {
        select: () => chain,
        eq: () => chain,
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({
          data:
            table === "ai_purpose_bindings"
              ? state.binding
              : table === "organizations"
                ? { settings: state.settings }
                : table === "ai_models"
                  ? state.catalogo
                  : state.credencial,
        }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  decryptKey: () => "chave-decifrada-da-organizacao",
  byteaToBuffer: (v: unknown) => v,
}));

const { resolverModeloDoPonto: resolveTemplatePoint } = await import("@/lib/ai/gateway-binding");

const ORG = "33333333-3333-4333-8333-333333333333";
const TEMPLATE_PATTERN_OF_OPENAI = "gpt-5.6-terra";

beforeEach(() => {
  for (const k of Object.keys(envMock)) delete envMock[k];
  state.binding = null;
  state.credencial = null;
  state.settings = { llm: { provider: "openai" } };
  state.catalogo = { provider: "openai" };
  state.leiturasDeOrganizacao = 0;
});

describe("the worker responds with the installation key", () => {
  it("only with OPENAI_API_KEY, the catalog id solves the point", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.modelId).toBe(TEMPLATE_PATTERN_OF_OPENAI);
    expect(resolvido?.origem).toBe("padrao");
  });

  it("the id that reaches the provider is the one from the catalog, without the route", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);
    const instanciado = resolvido?.model as { modelId?: string } | undefined;

    expect(typeof resolvido?.model).toBe("object");
    expect(instanciado?.modelId).toBe(TEMPLATE_PATTERN_OF_OPENAI);
  });

  it("binding without usable credentials also falls under the installation key", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    state.binding = {
      provider: "openai",
      credential_id: null,
      model_id: TEMPLATE_PATTERN_OF_OPENAI,
      base_url: null,
    };

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("padrao");
  });

  it("without any key in the environment the outcome remains the same", async () => {
    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);

    expect(resolvido).toBeNull();
  });

  it("id from another provider does not become a call with the OpenAI key", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolveTemplatePoint(
      "bot_respond",
      ORG,
      "anthropic/claude-haiku-4-5",
    );

    expect(resolvido).toBeNull();
  });

  it("prefixed canonical id continues resolving — old rung non-regression", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, "openai/gpt-5.6-terra");

    expect(resolvido).not.toBeNull();
    expect(resolvido?.modelId).toBe("openai/gpt-5.6-terra");
  });

  it("prefixed id does not pay for reading from the organization's provider", async () => {
    state.settings = { llm: { provider: "anthropic" } };
    envMock.ANTHROPIC_API_KEY = "sk-ant";

    const resolvido = await resolveTemplatePoint(
      "sentiment_classify",
      ORG,
      "anthropic/claude-haiku-4-5",
    );

    expect(resolvido).not.toBeNull();
    expect(state.leiturasDeOrganizacao).toBe(1);
  });

  it("path 1 — the ACCOUNT key responds, with no key in the environment", async () => {


    state.settings = { llm: { provider: "openai" } };
    state.credencial = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("credencial_da_organizacao");
  });

  it("path 2 — no key in the account, the person who responds is the PLATFORM key", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    state.settings = { llm: { provider: "openai" } };

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("padrao");
  });

  it("account with the provider WITHOUT a key in the environment: the step is that of the MODEL in the catalog", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    state.settings = { llm: { provider: "anthropic" } };
    state.catalogo = { provider: "openai" };

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, TEMPLATE_PATTERN_OF_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("padrao");
  });

  it("the catalog does not become a free pass: another provider's ID remains unanswered", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    state.settings = { llm: { provider: "anthropic" } };
    state.catalogo = { provider: "anthropic" };

    const resolvido = await resolveTemplatePoint("bot_respond", ORG, "claude-haiku-4-5");

    expect(resolvido).toBeNull();
  });
});

describe("the rating default on an already installed VPS (#2377)", () => {
  const HAIKU = "anthropic/claude-haiku-4-5";

  it("org in openai WITHOUT own executable pair and only the Anthropic key: classifies with the floor, not for", async () => {
    state.settings = { llm: { provider: "openai" } };
    envMock.ANTHROPIC_API_KEY = "sk-ant";

    const r = await resolveTemplatePoint("sentiment_classify", ORG, HAIKU, { naFaltaUsarOPadraoDaOrganizacao: true });

    expect(r?.modelId).toBe(HAIKU);
    expect(r?.origem).toBe("padrao");
  });

  it("org in openai WITH own executable pair: sorts with its pair, not with Claude", async () => {
    state.settings = { llm: { provider: "openai", default_model: TEMPLATE_PATTERN_OF_OPENAI } };
    envMock.ANTHROPIC_API_KEY = "sk-ant";
    envMock.OPENAI_API_KEY = "sk-openai";

    const r = await resolveTemplatePoint("sentiment_classify", ORG, HAIKU, { naFaltaUsarOPadraoDaOrganizacao: true });

    expect(r?.modelId).toBe(`openai/${TEMPLATE_PATTERN_OF_OPENAI}`);
  });
});
