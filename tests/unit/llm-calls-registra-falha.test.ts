import { describe, expect, it, vi } from "vitest";

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const ORG = "22222222-2222-4222-8222-222222222222";

function poolThatWrites(paramsOfOrg: Record<string, unknown> = {}) {
  const inserts: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "anthropic",
              default_model: "claude-padrao",
              params: paramsOfOrg,
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings")) return { rows: [] };
    if (sql.includes("from ai_provider_credentials")) return { rows: [] };
    if (sql.includes("insert into llm_calls")) {
      inserts.push({ sql, params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts };
}


function registryThatFailure(error: unknown) {
  const factoryLocal = () =>
    ({
      specificationVersion: "v3",
      provider: "anthropic",
      modelId: "claude-padrao",
      doGenerate: async () => {
        throw error;
      },
    }) as never;
  return { anthropic: factoryLocal, openai: factoryLocal, google: factoryLocal, openrouter: factoryLocal };
}

const KEY_SENTINELA = "sk-CHAVE-QUE-NUNCA-PODE-VAZAR-9f3a2b";
const cfg = { anthropicApiKey: KEY_SENTINELA, cacheTtl: "1h" as const };

async function callWithError(error: unknown) {
  const { pool, inserts } = poolThatWrites();
  let launched: unknown = null;
  try {
    await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
      { registry: registryThatFailure(error) },
    );
  } catch (e) {
    launched = e;
  }
  const rowOfError = inserts.find((i) => i.sql.includes("'erro'"));
  return { inserts, lancou: launched, linhaDeErro: rowOfError };
}

describe("the failed call becomes a line in the log", () => {
  it("writes a line to llm_calls when the provider refuses", async () => {
    const { linhaDeErro: rowOfError } = await callWithError(new Error("401 Unauthorized: invalid api key"));
    expect(
      rowOfError,
      "provedor recusou e nada foi gravado — é o buraco original, não uma regressão qualquer",
    ).toBeDefined();
    expect(rowOfError!.params).toContain(ORG);
    expect(rowOfError!.params).toContain("agent_turn");
  });

  it("the error CONTINUES to appear for the caller", async () => {


    const { lancou: launched } = await callWithError(new Error("401 Unauthorized"));
    expect(launched).toBeInstanceOf(Error);
  });

  it("does not write SUCCESS line when failed", async () => {


    const { inserts } = await callWithError(new Error("boom"));
    expect(inserts.filter((i) => i.sql.includes("'ok'"))).toHaveLength(0);
    expect(inserts).toHaveLength(1);
  });

  it("does not charge tokens or costs for a call that did not happen", async () => {
    const { linhaDeErro: rowOfError } = await callWithError(new Error("boom"));


    expect(rowOfError!.sql).toMatch(/0, 0, 0, 0, null/);
  });
});

describe("classification separates problems that require different conversations", () => {
  const codeOf = async (error: unknown): Promise<string> => {
    const { linhaDeErro: rowOfError } = await callWithError(error);

    return String(rowOfError!.params[8]);
  };

  it("key refused", async () => {
    expect(await codeOf(new Error("401 Unauthorized"))).toBe("credencial_recusada");
    expect(await codeOf(new Error("invalid api key provided"))).toBe("credencial_recusada");
    expect(await codeOf(Object.assign(new Error("nope"), { statusCode: 403 }))).toBe(
      "credencial_recusada",
    );
  });

  it("model that does not exist", async () => {
    expect(await codeOf(new Error("model not found: gpt-9"))).toBe("modelo_inexistente");
    expect(await codeOf(Object.assign(new Error("x"), { statusCode: 404 }))).toBe(
      "modelo_inexistente",
    );
  });

  it("limit or balance", async () => {
    expect(await codeOf(new Error("rate limit exceeded"))).toBe("limite_ou_saldo");
    expect(await codeOf(new Error("insufficient credits"))).toBe("limite_ou_saldo");
    expect(await codeOf(Object.assign(new Error("x"), { statusCode: 429 }))).toBe(
      "limite_ou_saldo",
    );
  });

  it("provider offline", async () => {
    expect(await codeOf(Object.assign(new Error("x"), { statusCode: 503 }))).toBe(
      "provedor_indisponivel",
    );
    expect(await codeOf(new Error("fetch failed"))).toBe("provedor_indisponivel");
  });

  it("what doesn't fit becomes unknown, not a guess", async () => {


    expect(await codeOf(new Error("algo completamente inesperado"))).toBe("erro_desconhecido");
  });

  it("different providers with the SAME problem receive the same code", async () => {
    const anthropic = await codeOf(new Error("authentication_error: invalid x-api-key"));
    const openai = await codeOf(Object.assign(new Error("Incorrect API key"), { status: 401 }));
    expect(anthropic).toBe(openai);
  });
});

describe("what can NEVER enter the log", () => {
  it("the error message is truncated", async () => {
    const { linhaDeErro: rowOfError } = await callWithError(new Error("x".repeat(5000)));
    expect(String(rowOfError!.params[9]).length).toBeLessThanOrEqual(500);
  });

  it("the content of the conversation does not go together", async () => {


    const { pool, inserts } = poolThatWrites();
    await runModelCall(
      pool,
      cfg,
      {
        tenantId: ORG,
        purpose: "agent_turn",
        messages: [{ role: "user", content: "meu CPF é 123.456.789-00" }],
      },
      { registry: registryThatFailure(new Error("boom")) },
    ).catch(() => {});
    const everything = JSON.stringify(inserts);
    expect(everything).not.toContain("123.456.789-00");
    expect(everything).not.toContain("CPF");
  });

  it("the provider key does not come with it", async () => {
    const { pool, inserts } = poolThatWrites();
    await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
      { registry: registryThatFailure(new Error("boom")) },
    ).catch(() => {});
    expect(JSON.stringify(inserts)).not.toContain(KEY_SENTINELA);
  });
});

describe("the origin of the choice travels with the log", () => {
  it("success records where the decision to use that model came from", async () => {

    const { pool, inserts } = poolThatWrites();
    const okRegistry = {
      anthropic: () =>
        ({
          specificationVersion: "v3",
          provider: "anthropic",
          modelId: "claude-padrao",
          doGenerate: async () => ({
            content: [{ type: "text", text: "ok" }],
            finishReason: { unified: "stop", raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
            warnings: [],
          }),
        }) as never,
    };
    await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "compaction", messages: [{ role: "user", content: "oi" }] },
      { registry: okRegistry },
    );
    expect(inserts[0]!.params).toContain("padrao_da_organizacao");
  });

  it("the failure also records the origin", async () => {
    const { linhaDeErro: rowOfError } = await callWithError(new Error("boom"));
    expect(rowOfError!.params).toContain("padrao_da_organizacao");
  });
});

describe("auxiliary call outgoing ceiling", () => {
  it.each([
    [undefined, 2200, 2200],
    [1000, 2200, 1000],
    [3200, undefined, 3200],
  ])(
    "configuration %s and request %s arrive at the provider as %s",
    async (configured, requested, expected) => {
      const { pool } = poolThatWrites(
        configured === undefined ? {} : { maxOutputTokens: configured },
      );
      let received: unknown;
      const factory = () =>
        ({
          specificationVersion: "v3",
          provider: "anthropic",
          modelId: "claude-padrao",
          doGenerate: async (options: { maxOutputTokens?: number }) => {
            received = options.maxOutputTokens;
            throw new Error("fim da sonda de limite");
          },
        }) as never;
      await expect(
        runModelCall(
          pool,
          cfg,
          {
            tenantId: ORG,
            purpose: "prospecting_agent_setup_chat",
            maxOutputTokens: requested,
            messages: [{ role: "user", content: "Organize minha proposta." }],
          },
          {
            registry: { anthropic: factory, openai: factory, google: factory, openrouter: factory },
          },
        ),
      ).rejects.toThrow("fim da sonda");
      expect(received).toBe(expected);
    },
  );
});

describe("auxiliary call cancellation", () => {
  it("stops the provider and logs the failure without returning a late response", async () => {
    const { pool, inserts } = poolThatWrites();
    const controller = new AbortController();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const factory = () =>
      ({
        specificationVersion: "v3",
        provider: "anthropic",
        modelId: "claude-padrao",
        doGenerate: async ({ abortSignal }: { abortSignal?: AbortSignal }) => {
          expect(abortSignal).toBeDefined();
          entered();
          return new Promise((resolveLocal, reject) => {
            abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason), {
              once: true,
            });
          });
        },
      }) as never;
    const call = runModelCall(
      pool,
      cfg,
      {
        tenantId: ORG,
        purpose: "prospecting_agent_setup_chat",
        messages: [{ role: "user", content: "Monte o agente." }],
        abortSignal: controller.signal,
      },
      { registry: { anthropic: factory } },
    );
    const rejected = expect(call).rejects.toMatchObject({ name: "AbortError" });
    await started;
    controller.abort();
    await rejected;
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.params).toContain("prospecting_agent_setup_chat");
  });

  it("does not initiate an already canceled call and preserves its failure record", async () => {
    const { pool, inserts } = poolThatWrites();
    const factory = vi.fn();
    await expect(
      runModelCall(
        pool,
        cfg,
        {
          tenantId: ORG,
          messages: [{ role: "user", content: "Monte o agente." }],
          abortSignal: AbortSignal.abort(),
        },
        { registry: { anthropic: factory } },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(factory).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
  });
});
