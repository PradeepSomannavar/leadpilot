import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

const estado = vi.hoisted(() => ({
  binding: null as Record<string, unknown> | null,
  credencial: null as Record<string, unknown> | null,
  settings: null as unknown,
  /** Linha do catálogo `ai_models` para o id BARE que o teste usa. */
  catalogo: null as Record<string, unknown> | null,
  leiturasDeOrganizacao: 0,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela === "organizations") estado.leiturasDeOrganizacao += 1;
      const chain = {
        select: () => chain,
        eq: () => chain,
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({
          data:
            tabela === "ai_purpose_bindings"
              ? estado.binding
              : tabela === "organizations"
                ? { settings: estado.settings }
                : tabela === "ai_models"
                  ? estado.catalogo
                  : estado.credencial,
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

const { resolverModeloDoPonto } = await import("@/lib/ai/gateway-binding");

const ORG = "33333333-3333-4333-8333-333333333333";
const MODELO_PADRAO_DA_OPENAI = "gpt-5.6-terra";

beforeEach(() => {
  for (const k of Object.keys(envMock)) delete envMock[k];
  estado.binding = null;
  estado.credencial = null;
  estado.settings = { llm: { provider: "openai" } };
  estado.catalogo = { provider: "openai" };
  estado.leiturasDeOrganizacao = 0;
});

describe("o worker responde com a chave da instalação", () => {
  it("só com OPENAI_API_KEY, o id do catálogo resolve o ponto", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.modelId).toBe(MODELO_PADRAO_DA_OPENAI);
    expect(resolvido?.origem).toBe("padrao");
  });

  it("o id que chega ao provedor é o do catálogo, sem a rota", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);
    const instanciado = resolvido?.model as { modelId?: string } | undefined;

    expect(typeof resolvido?.model).toBe("object");
    expect(instanciado?.modelId).toBe(MODELO_PADRAO_DA_OPENAI);
  });

  it("binding sem credencial utilizável também cai na chave da instalação", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    estado.binding = {
      provider: "openai",
      credential_id: null,
      model_id: MODELO_PADRAO_DA_OPENAI,
      base_url: null,
    };

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("padrao");
  });

  it("sem chave nenhuma no ambiente o desfecho continua o mesmo", async () => {
    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);

    expect(resolvido).toBeNull();
  });

  it("id de outro provedor não vira chamada com a chave da OpenAI", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolverModeloDoPonto(
      "bot_respond",
      ORG,
      "anthropic/claude-haiku-4-5",
    );

    expect(resolvido).toBeNull();
  });

  it("id canônico prefixado segue resolvendo — não-regressão do degrau antigo", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, "openai/gpt-5.6-terra");

    expect(resolvido).not.toBeNull();
    expect(resolvido?.modelId).toBe("openai/gpt-5.6-terra");
  });

  it("id prefixado não paga a leitura do provedor da organização", async () => {
    estado.settings = { llm: { provider: "anthropic" } };
    envMock.ANTHROPIC_API_KEY = "sk-ant";

    const resolvido = await resolverModeloDoPonto(
      "sentiment_classify",
      ORG,
      "anthropic/claude-haiku-4-5",
    );

    expect(resolvido).not.toBeNull();
    expect(estado.leiturasDeOrganizacao).toBe(1);
  });

  it("caminho 1 — a chave da CONTA responde, sem chave nenhuma no ambiente", async () => {
    // Sem `OPENAI_API_KEY` de propósito: quem paga é a credencial que a
    // organização cadastrou e validou em IA › Credenciais.
    estado.settings = { llm: { provider: "openai" } };
    estado.credencial = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("credencial_da_organizacao");
  });

  it("caminho 2 — sem chave na conta, quem responde é a chave da PLATAFORMA", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    estado.settings = { llm: { provider: "openai" } };

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("padrao");
  });

  it("conta no provedor SEM chave no ambiente: o degrau é o do MODELO no catálogo", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    estado.settings = { llm: { provider: "anthropic" } };
    estado.catalogo = { provider: "openai" };

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, MODELO_PADRAO_DA_OPENAI);

    expect(resolvido).not.toBeNull();
    expect(resolvido?.origem).toBe("padrao");
  });

  it("o catálogo não vira passe livre: id de outro provedor continua sem resposta", async () => {
    envMock.OPENAI_API_KEY = "sk-openai";
    estado.settings = { llm: { provider: "anthropic" } };
    estado.catalogo = { provider: "anthropic" };

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, "claude-haiku-4-5");

    expect(resolvido).toBeNull();
  });
});

describe("o default de classificação numa VPS já instalada (#2377)", () => {
  const HAIKU = "anthropic/claude-haiku-4-5";

  it("org em openai SEM par próprio executável e só a chave Anthropic: classifica com o piso, não para", async () => {
    estado.settings = { llm: { provider: "openai" } };
    envMock.ANTHROPIC_API_KEY = "sk-ant";

    const r = await resolverModeloDoPonto("sentiment_classify", ORG, HAIKU, { naFaltaUsarOPadraoDaOrganizacao: true });

    expect(r?.modelId).toBe(HAIKU);
    expect(r?.origem).toBe("padrao");
  });

  it("org em openai COM par próprio executável: classifica com o par dela, não com o Claude", async () => {
    estado.settings = { llm: { provider: "openai", default_model: MODELO_PADRAO_DA_OPENAI } };
    envMock.ANTHROPIC_API_KEY = "sk-ant";
    envMock.OPENAI_API_KEY = "sk-openai";

    const r = await resolverModeloDoPonto("sentiment_classify", ORG, HAIKU, { naFaltaUsarOPadraoDaOrganizacao: true });

    expect(r?.modelId).toBe(`openai/${MODELO_PADRAO_DA_OPENAI}`);
  });
});
