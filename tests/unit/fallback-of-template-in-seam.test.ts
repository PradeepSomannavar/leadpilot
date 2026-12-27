import { describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";

vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: () => Buffer.from(""),
  decryptKey: () => "chave-da-empresa",
}));

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADDRESS_DO_POINT = "https://gateway.do-principal.exemplo/v1";
const RESERVE = { provider: "anthropic", model: "claude-reserva-1" };

function poolFalse(opts: { enabledModels: string[] }) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "anthropic",
              default_model: "claude-padrao-da-org",
              params: {},
              enabled_models: opts.enabledModels,
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings")) {
      return {
        rows: [
          {
            purpose: "stage_classifier",
            provider: "openrouter",
            credential_id: null,
            model_id: "acme/principal-1",
            base_url: ADDRESS_DO_POINT,
            is_enabled: true,
          },
        ],
      };
    }
    if (sql.includes("from ai_provider_credentials")) {
      return { rows: [{ api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" }] };
    }
    if (sql.includes("insert into llm_calls")) return { rows: [{ id: "call-1" }] };
    return { rows: [] };
  });
  return { pool: { query } as never, consultas: queries };
}


function registry() {
  const calls: Array<{ provider: string; modelId: string; baseUrl: string | undefined }> = [];
  const factory = (provider: string, failure: boolean) => (api_Key: string, modelId: string, baseUrl?: string) => {
    calls.push({ provider, modelId, baseUrl });
    return {
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => {
        if (failure) {


          throw new APICallError({
            message: "Rate limit exceeded",
            url: `${baseUrl ?? "https://api.exemplo"}/chat/completions`,
            requestBodyValues: {},
            statusCode: 429,
            isRetryable: false,
          });
        }
        return {
          content: [{ type: "text", text: "resposta da reserva" }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        };
      },
    } as never;
  };
  return {
    chamadas: calls,
    registry: { openrouter: factory("openrouter", true), anthropic: factory("anthropic", false) },
  };
}

const cfg = {
  anthropicApiKey: "chave-anthropic-da-instalacao",
  openrouterApiKey: "chave-openrouter-da-instalacao",
  cacheTtl: "1h" as const,
};

function call(enabledModels: string[]) {
  const { pool, consultas: queries } = poolFalse({ enabledModels });
  const { registry: reg, chamadas: calls } = registry();
  const execution = runModelCall(
    pool,
    cfg,
    {
      tenantId: ORG,
      purpose: "stage_classifier",
      messages: [{ role: "user", content: "oi" }],
      llmOverride: { reservaDeModelo: RESERVE },
    },
    { registry: reg, agora: new Date("2026-11-15T12:00:00.000Z") },
  );
  return { execucao: execution, consultas: queries, chamadas: calls };
}

describe("the template reservation in seam", () => {
  it("the main exceeds the quota and the reserve responds with its model", async () => {
    const { execucao: execution, chamadas: calls } = call([]);
    const r = await execution;
    expect(r.result.text).toBe("resposta da reserva");
    expect(calls.map((c) => c.provider)).toEqual(["openrouter", "anthropic"]);
    expect(calls[1]!.modelId).toBe("claude-reserva-1");

    expect(r.provider).toBe("anthropic");
    expect(r.model).toBe("claude-reserva-1");
    expect(r.origem).toBe("reserva_do_modelo");
  });

  it("the reserve does NOT inherit the address of the main point", async () => {
    const { execucao: execution, chamadas: calls } = call([]);
    await execution;
    expect(calls[0]!.baseUrl).toBe(ADDRESS_DO_POINT);
    expect(calls[1]!.baseUrl).not.toBe(ADDRESS_DO_POINT);
  });

  it("reservation outside the list of released models is not called, and the original error goes up", async () => {
    const { execucao: execution, chamadas: calls } = call(["acme/principal-1"]);
    await expect(execution).rejects.toThrow(/Rate limit exceeded/);
    expect(calls.map((c) => c.provider)).toEqual(["openrouter"]);
  });
});
