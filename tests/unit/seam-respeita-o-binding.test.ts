import { describe, expect, it, vi } from "vitest";

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const ORG = "11111111-1111-4111-8111-111111111111";

interface LinhaBinding {
  provider: string;
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
  is_enabled: boolean;
}

function poolFalso(opts: {
  binding?: LinhaBinding | null;
  llmSettings?: Record<string, unknown>;
  erroNoBinding?: boolean;
}) {
  const inserts: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: opts.llmSettings ?? {
              provider: "anthropic",
              default_model: "claude-padrao-da-org",
              params: {},
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings")) {
      if (opts.erroNoBinding) throw new Error('relation "ai_purpose_bindings" does not exist');
      return { rows: opts.binding ? [opts.binding] : [] };
    }
    if (sql.includes("from ai_provider_credentials")) {
      return { rows: [] }; // sem BYOK → cai na chave de plataforma
    }
    if (sql.includes("insert into llm_calls")) {
      inserts.push({ sql, params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts, query };
}

/** Registry que registra COM O QUE foi chamado — o ponto de verdade. */
function registrySpiao() {
  const chamadas: Array<{ provider: string; apiKey: string; modelId: string }> = [];
  const fabrica = (provider: string) => (apiKey: string, modelId: string) => {
    chamadas.push({ provider, apiKey, modelId });
    return {
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    } as never;
  };
  return {
    chamadas,
    registry: {
      anthropic: fabrica("anthropic"),
      openai: fabrica("openai"),
      openrouter: fabrica("openrouter"),
    },
  };
}

const cfg = { anthropicApiKey: "chave-anthropic", openaiApiKey: "chave-openai", cacheTtl: "1h" as const };

async function rodar(opts: Parameters<typeof poolFalso>[0] & { purpose: string; model?: string }) {
  const { pool, inserts } = poolFalso(opts);
  const { registry, chamadas } = registrySpiao();
  const r = await runModelCall(
    pool,
    cfg,
    {
      tenantId: ORG,
      purpose: opts.purpose,
      messages: [{ role: "user", content: "oi" }],
      ...(opts.model !== undefined ? { model: opts.model } : {}),
    },
    { registry },
  );
  return { resultado: r, chamadas, inserts };
}

describe("o seam usa o modelo que o painel escolheu", () => {
  it("sem binding, nada muda — segue o padrão da organização", () => {
    return rodar({ purpose: "stage_classifier", binding: null }).then(({ chamadas, resultado }) => {
      expect(chamadas).toHaveLength(1);
      expect(chamadas[0]).toMatchObject({ provider: "anthropic", modelId: "claude-padrao-da-org" });
      expect(resultado.origem).toBe("padrao_da_organizacao");
    });
  });

  it("com binding, o modelo E o provider do painel chegam à fábrica", async () => {
    const { chamadas, resultado } = await rodar({
      purpose: "stage_classifier",
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "gpt-5-mini",
        base_url: null,
        is_enabled: true,
      },
    });
    expect(chamadas[0]).toMatchObject({ provider: "openai", modelId: "gpt-5-mini" });
    expect(chamadas[0]?.apiKey).toBe("chave-openai");
    expect(resultado.origem).toBe("binding");
  });

  it("o binding vence a variável de ambiente que o call site passou", async () => {
    const { chamadas, resultado } = await rodar({
      purpose: "compaction",
      model: "modelo-da-variavel-de-ambiente",
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "gpt-5-nano",
        base_url: null,
        is_enabled: true,
      },
    });
    expect(chamadas[0]?.modelId).toBe("gpt-5-nano");
    expect(resultado.origem).toBe("binding");
    expect(resultado.avisos.join(" ")).toContain("modelo-da-variavel-de-ambiente");
  });

  it("binding desligado não é aplicado", async () => {
    const { chamadas } = await rodar({
      purpose: "compaction",
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "NAO-DEVE-SER-USADO",
        base_url: null,
        is_enabled: false,
      },
    });
    expect(chamadas[0]?.modelId).toBe("claude-padrao-da-org");
  });

  it("cada ponto é resolvido pelo SEU purpose", async () => {
    const { pool } = poolFalso({
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "gpt-5-mini",
        base_url: null,
        is_enabled: true,
      },
    });
    const { registry } = registrySpiao();
    await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "jailbreak_detect", messages: [{ role: "user", content: "oi" }] },
      { registry },
    );
    const consultaDeBinding = (pool as unknown as { query: ReturnType<typeof vi.fn> }).query.mock.calls.find(
      (c: unknown[]) => String(c[0]).includes("from ai_purpose_bindings"),
    );
    expect(consultaDeBinding, "o seam nem consultou a tabela de bindings").toBeDefined();
    expect(consultaDeBinding?.[1]).toEqual([ORG, "jailbreak_detect"]);
  });
});

describe("quando a tabela de bindings não responde", () => {
  it("a chamada continua, no padrão da organização", async () => {
    const { chamadas } = await rodar({ purpose: "compaction", erroNoBinding: true });
    expect(chamadas[0]?.modelId).toBe("claude-padrao-da-org");
  });

  it("mas AVISA — a falha não pode ser silenciosa", async () => {
    const { pool } = poolFalso({ erroNoBinding: true });
    const { registry } = registrySpiao();
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "compaction", messages: [{ role: "user", content: "oi" }] },
      { registry, log: log as never },
    );
    const avisos = log.warn.mock.calls.map((c) => String(c[0]));
    expect(avisos.some((m) => m.includes("binding"))).toBe(true);
  });
});

describe("o custo é atribuído ao ponto certo", () => {
  it("llm_calls grava o purpose e o provider efetivamente usado", async () => {
    const { inserts } = await rodar({
      purpose: "flywheel_judge",
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "gpt-5-mini",
        base_url: null,
        is_enabled: true,
      },
    });
    expect(inserts).toHaveLength(1);
    const params = inserts[0]!.params;
    expect(params).toContain("flywheel_judge");
    expect(params).toContain("openai");
    expect(params).toContain("gpt-5-mini");
  });
});

describe("a reserva de formato do fechamento passa por cima do binding do ponto — e só dele", () => {
  const BINDING_DO_CHECKPOINT: LinhaBinding = {
    provider: "openai",
    credential_id: null,
    model_id: "gpt-5-mini",
    base_url: null,
    is_enabled: true,
  };

  async function fechamento(opts: { purpose?: string; reservaDeFormato?: true; semOverride?: boolean }) {
    const { pool, inserts } = poolFalso({ binding: BINDING_DO_CHECKPOINT });
    const { registry, chamadas } = registrySpiao();
    const chamada = runModelCall(
      pool,
      cfg,
      {
        tenantId: ORG,
        purpose: opts.purpose ?? "checkpoint",
        model: "claude-do-agente",
        ...(opts.semOverride ? {} : { llmOverride: { provider: "anthropic", credentialId: null } }),
        ...(opts.reservaDeFormato ? { reservaDeFormato: opts.reservaDeFormato } : {}),
        messages: [{ role: "user", content: "oi" }],
      },
      { registry },
    );
    return { chamada, chamadas, inserts };
  }

  it("⭐ com a flag, a chamada vai ao modelo e ao provedor do agente, e a linha grava a origem reserva_de_formato", async () => {
    const { chamada, chamadas, inserts } = await fechamento({ reservaDeFormato: true });
    const resultado = await chamada;
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toMatchObject({ provider: "anthropic", modelId: "claude-do-agente", apiKey: "chave-anthropic" });
    expect(resultado.origem).toBe("reserva_de_formato");
    expect(resultado.model).toBe("claude-do-agente");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.params).toContain("reserva_de_formato");
  });

  it("cerca: sem a flag, o binding do fechamento continua vencendo", async () => {
    const { chamada, chamadas } = await fechamento({});
    const resultado = await chamada;
    expect(chamadas[0]).toMatchObject({ provider: "openai", modelId: "gpt-5-mini" });
    expect(resultado.origem).toBe("binding");
  });

  it("cerca: a flag fora do fechamento LANÇA antes de qualquer chamada ao provedor", async () => {
    const { chamada, chamadas } = await fechamento({ purpose: "stage_classifier", reservaDeFormato: true });
    await expect(chamada).rejects.toThrow("reservaDeFormato only exists for the turn closing");
    expect(chamadas).toHaveLength(0);
  });

  it("cerca: a flag sem o override do agente LANÇA antes de qualquer chamada ao provedor", async () => {
    const { chamada, chamadas } = await fechamento({ reservaDeFormato: true, semOverride: true });
    await expect(chamada).rejects.toThrow("reservaDeFormato only exists for the turn closing");
    expect(chamadas).toHaveLength(0);
  });
});
