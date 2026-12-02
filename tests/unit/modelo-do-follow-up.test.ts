import { describe, expect, it, vi } from "vitest";

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import type { LinhaDeBinding } from "@/lib/ai/pontos/resolver";

const ORG = "11111111-1111-4111-8111-111111111111";


const DO_AGENT = {
  model: "claude-sonnet-5",
  llmOverride: { provider: "anthropic", credentialId: null },
} as const;

const CHOICE_PANEL: LinhaDeBinding = {
  purpose: "followup_turn",
  provider: "openai",
  credential_id: null,
  model_id: "gpt-5.6-luna",
  base_url: null,
  is_enabled: true,
};

function poolFalse(bindings: Record<string, LinhaDeBinding> = {}) {
  const rows: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("settings->'llm'")) {
      return { rows: [{ llm: { provider: "anthropic", default_model: "claude-padrao-da-org" } }] };
    }
    if (sql.includes("from ai_purpose_bindings")) {
      const b = bindings[String(params[1])];
      return { rows: b && b.is_enabled ? [b] : [] };
    }
    if (sql.includes("from ai_provider_credentials")) return { rows: [] };
    if (sql.includes("insert into llm_calls")) {
      rows.push(params);
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, linhas: rows };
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
        content: [{ type: "text", text: "oi de novo" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    } as never;
  };
  return { chamadas: calls, registry: { anthropic: factory("anthropic"), openai: factory("openai") } };
}

const CFG = { anthropicApiKey: "chave-anthropic", openaiApiKey: "chave-openai", cacheTtl: "1h" as const };

async function call(purpose: string, bindings: Record<string, LinhaDeBinding> = {}) {
  const { registry, chamadas: calls } = registrySpiao();
  const { pool, linhas: rows } = poolFalse(bindings);
  const r = await runModelCall(
    pool,
    CFG,
    { tenantId: ORG, purpose, ...DO_AGENT, messages: [{ role: "user", content: "retome a conversa" }] },
    { registry },
  );
  return { r, chamadas: calls, linhas: rows };
}


const column = { purpose: 4, provider: 5, model: 6, origem: 13 } as const;

describe("followup_turn no seam", () => {
  it("with choice on the panel: the factory receives the panel model, with the provider and its key", async () => {
    const { r, chamadas: calls, linhas: rows } = await call("followup_turn", { followup_turn: CHOICE_PANEL });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ provider: "openai", apiKey: "chave-openai", modelId: "gpt-5.6-luna" });
    expect(r.origem).toBe("binding");


    expect(rows).toHaveLength(1);
    expect(rows[0]![column.purpose]).toBe("followup_turn");
    expect(rows[0]![column.provider]).toBe("openai");
    expect(rows[0]![column.model]).toBe("gpt-5.6-luna");
    expect(rows[0]![column.origem]).toBe("binding");
  });

  it("no choice: the model of the published version, with the same origin", async () => {
    const { r, chamadas: calls, linhas: rows } = await call("followup_turn");

    expect(calls).toEqual([{ provider: "anthropic", apiKey: "chave-anthropic", modelId: "claude-sonnet-5" }]);
    expect(r.origem).toBe("agente_publicado");
    expect(rows[0]![column.purpose]).toBe("followup_turn");
    expect(rows[0]![column.origem]).toBe("agente_publicado");
  });

  it("choose OFF: return to the published version", async () => {
    const { chamadas: calls, r } = await call("followup_turn", {
      followup_turn: { ...CHOICE_PANEL, is_enabled: false },
    });
    expect(calls).toEqual([{ provider: "anthropic", apiKey: "chave-anthropic", modelId: "claude-sonnet-5" }]);
    expect(r.origem).toBe("agente_publicado");
  });

  it("control: `agent_turn` with the same binding recorded for it remains in the agent model", async () => {


    const { chamadas: calls, r, linhas: rows } = await call("agent_turn", {
      agent_turn: { ...CHOICE_PANEL, purpose: "agent_turn" },
      followup_turn: CHOICE_PANEL,
    });
    expect(calls).toEqual([{ provider: "anthropic", apiKey: "chave-anthropic", modelId: "claude-sonnet-5" }]);
    expect(r.origem).toBe("agente_publicado");
    expect(rows[0]![column.purpose]).toBe("agent_turn");
  });

  it("the follow-up binding does not leak into the response to the client", async () => {


    const { chamadas: calls } = await call("agent_turn", { followup_turn: CHOICE_PANEL });
    expect(calls).toEqual([{ provider: "anthropic", apiKey: "chave-anthropic", modelId: "claude-sonnet-5" }]);
  });
});
