import { describe, expect, it, vi } from "vitest";

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const ORG = "11111111-1111-4111-8111-111111111111";

interface RowBinding {
  provider: string;
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
  is_enabled: boolean;
}

function poolFalse(opts: {
  binding?: RowBinding | null;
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
      return { rows: [] };
    }
    if (sql.includes("insert into llm_calls")) {
      inserts.push({ sql, params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts, query };
}


function registrySpiao() {
  const calls: Array<{ provider: string; apiKey: string; modelId: string }> = [];
  const factory = (provider: string) => (apiKey: string, modelId: string) => {
    calls.push({ provider, apiKey, modelId });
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
    chamadas: calls,
    registry: {
      anthropic: factory("anthropic"),
      openai: factory("openai"),
      openrouter: factory("openrouter"),
    },
  };
}

const cfg = { anthropicApiKey: "chave-anthropic", openaiApiKey: "chave-openai", cacheTtl: "1h" as const };

async function run(opts: Parameters<typeof poolFalse>[0] & { purpose: string; model?: string }) {
  const { pool, inserts } = poolFalse(opts);
  const { registry, chamadas: calls } = registrySpiao();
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
  return { resultado: r, chamadas: calls, inserts };
}

describe("seam uses the template the panel chose", () => {
  it("without binding, nothing changes — follows the organization's standard", () => {
    return run({ purpose: "stage_classifier", binding: null }).then(({ chamadas: calls, resultado: result }) => {
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ provider: "anthropic", modelId: "claude-padrao-da-org" });
      expect(result.origem).toBe("padrao_da_organizacao");
    });
  });

  it("with binding, the model AND the panel provider arrive at the factory", async () => {
    const { chamadas: calls, resultado: result } = await run({
      purpose: "stage_classifier",
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "gpt-5-mini",
        base_url: null,
        is_enabled: true,
      },
    });
    expect(calls[0]).toMatchObject({ provider: "openai", modelId: "gpt-5-mini" });
    expect(calls[0]?.apiKey).toBe("chave-openai");
    expect(result.origem).toBe("binding");
  });

  it("the binding overcomes the environment variable that the call site passed", async () => {
    const { chamadas: calls, resultado: result } = await run({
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
    expect(calls[0]?.modelId).toBe("gpt-5-nano");
    expect(result.origem).toBe("binding");
    expect(result.avisos.join(" ")).toContain("modelo-da-variavel-de-ambiente");
  });

  it("binding off is not applied", async () => {
    const { chamadas: calls } = await run({
      purpose: "compaction",
      binding: {
        provider: "openai",
        credential_id: null,
        model_id: "NAO-DEVE-SER-USADO",
        base_url: null,
        is_enabled: false,
      },
    });
    expect(calls[0]?.modelId).toBe("claude-padrao-da-org");
  });

  it("each point is resolved by YOUR purpose", async () => {
    const { pool } = poolFalse({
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
    const queryOfBinding = (pool as unknown as { query: ReturnType<typeof vi.fn> }).query.mock.calls.find(
      (c: unknown[]) => String(c[0]).includes("from ai_purpose_bindings"),
    );
    expect(queryOfBinding, "o seam nem consultou a tabela de bindings").toBeDefined();
    expect(queryOfBinding?.[1]).toEqual([ORG, "jailbreak_detect"]);
  });
});

describe("when the bindings table does not respond", () => {
  it("the call continues, according to the organization's standard", async () => {
    const { chamadas: calls } = await run({ purpose: "compaction", erroNoBinding: true });
    expect(calls[0]?.modelId).toBe("claude-padrao-da-org");
  });

  it("but WARNING — the failure cannot be silent", async () => {
    const { pool } = poolFalse({ erroNoBinding: true });
    const { registry } = registrySpiao();
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "compaction", messages: [{ role: "user", content: "oi" }] },
      { registry, log: log as never },
    );
    const notices = log.warn.mock.calls.map((c) => String(c[0]));
    expect(notices.some((m) => m.includes("binding"))).toBe(true);
  });
});

describe("the cost is assigned to the right point", () => {
  it("llm_calls records the purpose and provider actually used", async () => {
    const { inserts } = await run({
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

describe("the closure format reservation goes over the point binding — and only over it", () => {
  const BINDING_DO_CHECKPOINT: RowBinding = {
    provider: "openai",
    credential_id: null,
    model_id: "gpt-5-mini",
    base_url: null,
    is_enabled: true,
  };

  async function closing(opts: { purpose?: string; reservaDeFormato?: true; semOverride?: boolean }) {
    const { pool, inserts } = poolFalse({ binding: BINDING_DO_CHECKPOINT });
    const { registry, chamadas: calls } = registrySpiao();
    const call = runModelCall(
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
    return { chamada: call, chamadas: calls, inserts };
  }

  it("⭐ with the flag, the call goes to the model and the agent provider, and the line writes the source_format_reservation", async () => {
    const { chamada: call, chamadas: calls, inserts } = await closing({ reservaDeFormato: true });
    const result = await call;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ provider: "anthropic", modelId: "claude-do-agente", apiKey: "chave-anthropic" });
    expect(result.origem).toBe("reserva_de_formato");
    expect(result.model).toBe("claude-do-agente");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.params).toContain("reserva_de_formato");
  });

  it("fence: without the flag, the closure binding continues to expire", async () => {
    const { chamada: call, chamadas: calls } = await closing({});
    const result = await call;
    expect(calls[0]).toMatchObject({ provider: "openai", modelId: "gpt-5-mini" });
    expect(result.origem).toBe("binding");
  });

  it("fence: the flag outside the closure THROWS before any call to the provider", async () => {
    const { chamada: call, chamadas: calls } = await closing({ purpose: "stage_classifier", reservaDeFormato: true });
    await expect(call).rejects.toThrow("reservaDeFormato only exists for the turn closing");
    expect(calls).toHaveLength(0);
  });

  it("fence: the flag without the agent override THROWS before any call to the provider", async () => {
    const { chamada: call, chamadas: calls } = await closing({ reservaDeFormato: true, semOverride: true });
    await expect(call).rejects.toThrow("reservaDeFormato only exists for the turn closing");
    expect(calls).toHaveLength(0);
  });
});
