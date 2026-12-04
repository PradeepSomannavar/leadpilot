import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";
import { classifyIntent } from "@/lib/agent-engine/agent/intent-classifier";
import { decidirBinding } from "@/lib/ai/pontos/resolver";

function poolRouter(config: Record<string, unknown>): pg.Pool {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ id: "r1", name: "R", config, fallback_agent_id: null }] })
    .mockResolvedValueOnce({
      rows: [{ agent_id: "a1", intent_name: "vendas", intent_description: "Quer comprar", examples: [] }],
    });
  return { query } as unknown as pg.Pool;
}

async function templateDecided(config: Record<string, unknown>) {
  const router = await loadActiveRouter(poolRouter(config), "org1", "cs1");
  const runModelCall = vi.fn().mockResolvedValue({ result: { text: '{"intent":"none","confidence":0}' } });
  await classifyIntent(
    {} as never,
    {} as never,
    { tenantId: "org1", leadId: null, jobId: null, router: router!, signal: "oi" },
    { log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never, runModelCall } as never,
  );
  const input = runModelCall.mock.calls[0]![2] as { model?: string };

  return decidirBinding({
    pontoId: "intent_router",
    binding: null,
    agentePublicado: null,
    modeloDeAmbiente: input.model,
    padraoDaOrganizacao: { provider: "openai", defaultModel: "gpt-5-mini" },
  });
}

describe("router in Automatic", () => {
  it("in an OpenAI-only organization, classify with the HER standard model — never with an Anthropic id", async () => {
    const d = await templateDecided({ classifier_model: null, classifier_provider: null });
    expect(d.provider).toBe("openai");
    expect(d.modelId).toBe("gpt-5-mini");
  });

  it("config without model key (old router) also falls under organization standard", async () => {
    const d = await templateDecided({});
    expect(d.modelId).toBe("gpt-5-mini");
  });

  it("model chosen on screen remains valid", async () => {
    const d = await templateDecided({ classifier_model: "gpt-5.4-mini", classifier_provider: "openai" });
    expect(d.modelId).toBe("gpt-5.4-mini");
  });
});
