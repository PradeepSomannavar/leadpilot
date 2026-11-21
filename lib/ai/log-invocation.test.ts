import { beforeEach, describe, expect, it, vi } from "vitest";

const bindings = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));
const credenciais = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));
const organizacao = vi.hoisted(() => ({ linha: null as Record<string, unknown> | null }));
/** O `.env` da instalação: vazio por padrão, cada caso põe só a chave que mede. */
const envDaInstalacao = vi.hoisted(() => ({}) as Record<string, string>);
const gravadas = vi.hoisted(() => ({ llm_calls: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela === "llm_calls") {
        return {
          insert: (linha: Record<string, unknown>) => {
            gravadas.llm_calls.push(linha);
            return Promise.resolve({ error: null });
          },
        };
      }
      const alvo =
        tabela === "ai_purpose_bindings" ? bindings : tabela === "organizations" ? organizacao : credenciais;
      const cadeia = {
        select: () => cadeia,
        eq: () => cadeia,
        not: () => cadeia,
        order: () => cadeia,
        limit: () => cadeia,
        maybeSingle: () => Promise.resolve({ data: alvo.linha, error: null }),
      };
      return cadeia;
    },
  }),
}));

vi.mock("@/lib/env", () => ({
  get env() {
    return envDaInstalacao;
  },
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  decryptKey: () => "chave-decifrada-da-organizacao",
  byteaToBuffer: (v: unknown) => v,
}));

const { logInvocation, providerDoModelo, provedorDaChamada } = await import(
  "@/lib/ai/log-invocation"
);
const { registrarChamadaDeIa } = await import("@/lib/ai/usage/registrar-chamada");
const { resolverModeloDoPonto } = await import("@/lib/ai/gateway-binding");
const { createAdminClient } = await import("@/lib/supabase/admin");

const ORG = "11111111-1111-4111-8111-111111111111";
const CREDENCIAL = "22222222-2222-4222-8222-222222222222";
/** O id REAL da instalação que abriu a issue: provedor personalizado servindo
 *  um id de agregador. Sem a barra, o defeito não existiria. */
const MODELO_DO_GROQ = "qwen/qwen3.8-27b";
const MODELO_DA_OPENROUTER = "meta-llama/llama-3.3-70b-instruct";

/** O log é fire-and-forget (`queueMicrotask`): dá o tick para ele gravar. */
async function drenar(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

async function comBinding(
  purpose: string,
  provider: string,
  modelId: string,
): Promise<Awaited<ReturnType<typeof resolverModeloDoPonto>>> {
  bindings.linha = {
    provider,
    credential_id: CREDENCIAL,
    model_id: modelId,
    base_url: "https://api.groq.com/openai/v1",
  };
  credenciais.linha = { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };
  return resolverModeloDoPonto(purpose, ORG, "anthropic/claude-haiku-4-5");
}

beforeEach(() => {
  bindings.linha = null;
  credenciais.linha = null;
  organizacao.linha = null;
  for (const k of Object.keys(envDaInstalacao)) delete envDaInstalacao[k];
  gravadas.llm_calls.length = 0;
});

describe("o provedor efetivo do binding vence o palpite por barra (#3098)", () => {
  it("binding `custom` com id de modelo que tem barra: a linha sai `custom`, não `openrouter`", async () => {
    const resolvido = await comBinding("sentiment_classify", "custom", MODELO_DO_GROQ);

    // O par que o worker confirma ao operador no log estruturado.
    expect(resolvido?.origem, "o binding do painel não atendeu o ponto").toBe("binding");
    expect(resolvido?.modelId).toBe(MODELO_DO_GROQ);
    expect(resolvido?.provider, "a resolução não diz de quem é o endereço").toBe("custom");
    // E o palpite sozinho MENTIRIA neste id — é o defeito da issue, e é o que dá
    // sentido a este caso. Sem esta linha, um `custom` fixo passaria igual.
    expect(providerDoModelo(MODELO_DO_GROQ)).toBe("openrouter");

    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "sentiment_classify",
      provider: resolvido!.provider,
      model: resolvido!.modelId,
      prompt_tokens: 120,
      completion_tokens: 14,
      latency_ms: 380,
      cost_cents: 0,
      finish_reason: null,
    });
    await drenar();

    expect(gravadas.llm_calls).toHaveLength(1);
    expect(gravadas.llm_calls[0]).toMatchObject({
      purpose: "sentiment_classify",
      provider: "custom",
      model: MODELO_DO_GROQ,
      status: "ok",
    });
  });

  it("binding `openrouter`: continua gravando `openrouter` (o conserto não quebra quem usa OpenRouter)", async () => {
    const resolvido = await comBinding("bot_respond", "openrouter", MODELO_DA_OPENROUTER);

    expect(resolvido?.origem).toBe("binding");
    expect(resolvido?.provider).toBe("openrouter");

    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "bot_respond",
      provider: resolvido!.provider,
      model: resolvido!.modelId,
      prompt_tokens: 900,
      completion_tokens: 120,
      latency_ms: 1400,
      cost_cents: 4,
      finish_reason: "stop",
    });
    await drenar();

    expect(gravadas.llm_calls[0]).toMatchObject({
      purpose: "bot_respond",
      provider: "openrouter",
      model: MODELO_DA_OPENROUTER,
    });
  });

  it("sem provedor informado, o palpite por barra PERMANECE (controle de compatibilidade)", async () => {
    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "triage_classify",
      model: MODELO_DA_OPENROUTER,
      prompt_tokens: 30,
      completion_tokens: 3,
      latency_ms: 210,
      cost_cents: null,
      finish_reason: null,
    });
    await drenar();

    expect(gravadas.llm_calls[0]).toMatchObject({
      provider: "openrouter",
      model: MODELO_DA_OPENROUTER,
    });
    expect(provedorDaChamada(undefined, MODELO_DA_OPENROUTER)).toBe("openrouter");
    expect(provedorDaChamada(null, MODELO_DA_OPENROUTER)).toBe("openrouter");
    expect(provedorDaChamada("   ", MODELO_DA_OPENROUTER)).toBe("openrouter");
    expect(provedorDaChamada(undefined, "modelo-sem-fabricante")).toBe("desconhecido");
    // E quem informa vence, inclusive contra um id que o palpite leria errado.
    expect(provedorDaChamada("custom", MODELO_DO_GROQ)).toBe("custom");
  });

  it("o ponto de visão de imagem: o binding dele também grava o provedor efetivo", async () => {
    const resolvido = await comBinding("visao_de_imagem", "custom", MODELO_DO_GROQ);

    expect(resolvido?.origem, "o binding do painel não atendeu a visão").toBe("binding");
    expect(resolvido?.provider).toBe("custom");

    await registrarChamadaDeIa(createAdminClient(), {
      organization_id: ORG,
      agent_id: null,
      contact_id: null,
      purpose: "visao_de_imagem",
      provider: resolvido!.provider,
      model: resolvido!.modelId,
      input_tokens: 812,
      output_tokens: 48,
      cost_cents: 1,
      latency_ms: 900,
      erro: null,
    });

    expect(gravadas.llm_calls[0]).toMatchObject({
      purpose: "visao_de_imagem",
      provider: "custom",
      model: MODELO_DO_GROQ,
      status: "ok",
    });
  });

  it("sem binding nem credencial da organização, quem atende é a chave da instalação: o provedor configurado NÃO vai para a linha", async () => {
    organizacao.linha = { settings: { llm: { provider: "openrouter" } } };
    credenciais.linha = null;
    envDaInstalacao.ANTHROPIC_API_KEY = "sk-ant-da-instalacao";

    const resolvido = await resolverModeloDoPonto("bot_respond", ORG, "anthropic/claude-sonnet-4-6");

    expect(resolvido?.origem, "a chave da instalação não atendeu o ponto").toBe("padrao");

    logInvocation({
      organization_id: ORG,
      agent_id: null,
      conversation_id: null,
      message_id: null,
      invocation_kind: "bot_respond",
      provider: resolvido!.provider,
      model: resolvido!.modelId,
      prompt_tokens: 900,
      completion_tokens: 120,
      latency_ms: 1400,
      cost_cents: 4,
      finish_reason: "stop",
    });
    await drenar();

    expect(gravadas.llm_calls[0]).toMatchObject({
      purpose: "bot_respond",
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4-6",
    });
  });
});
