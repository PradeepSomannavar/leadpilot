import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  decidirBinding,
  escolherModeloEconomico,
  type EntradaDaDecisao,
  type ModeloDoCatalogoEconomico,
} from "@/lib/ai/pontos/resolver";
import { esquecerCatalogoEconomico } from "@/lib/agent-engine/edge/llm/binding-do-ponto";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const m = (
  provider: string,
  model_id: string,
  input: number | null,
  output: number | null,
  over: Partial<ModeloDoCatalogoEconomico> = {},
): ModeloDoCatalogoEconomico => ({
  provider,
  model_id,
  input_price_per_million_cents: input,
  output_price_per_million_cents: output,
  supports_tools: true,
  supports_embedding: false,
  ...over,
});


const CATALOG = [
  m("anthropic", "claude-opus-5", 500, 2500),
  m("anthropic", "claude-sonnet-5", 200, 1000),
  m("anthropic", "claude-haiku-4-5", 100, 500),
  m("openai", "gpt-5.6-terra", 200, 1200),
  m("openai", "gpt-5.6-luna", 20, 120),
  m("openai", "gpt-5.4-nano", 20, 125),
  m("openai", "text-embedding-3-small", 2, 0, { supports_embedding: true }),
  m("google", "gemini-3.5-flash", 150, 900),
  m("google", "gemini-2.0-flash", 10, 40),
  m("google", "gemini-2.5-flash-lite", 10, 40),
];

describe("escolherModeloEconomico", () => {
  it("choose the cheapest from the SAME provider", () => {
    expect(escolherModeloEconomico(CATALOG, "anthropic", "claude-sonnet-5")).toBe("claude-haiku-4-5");
  });

  it("never chooses an embedding model, even though it is the cheapest", () => {


    expect(escolherModeloEconomico(CATALOG, "openai", "gpt-5.6-terra")).toBe("gpt-5.6-luna");
  });

  it("breaks ties deterministically (smallest output, then newest id)", () => {

    expect(escolherModeloEconomico(CATALOG, "openai", "gpt-5.6-terra")).toBe("gpt-5.6-luna");

    expect(escolherModeloEconomico(CATALOG, "google", "gemini-3.5-flash")).toBe("gemini-2.5-flash-lite");
  });

  it("does not change when the agent is already on the cheapest model", () => {
    expect(escolherModeloEconomico(CATALOG, "anthropic", "claude-haiku-4-5")).toBeNull();
  });

  it("Don't change when you don't know the price of the current model", () => {


    expect(escolherModeloEconomico(CATALOG, "anthropic", "claude-desconhecido")).toBeNull();
    expect(escolherModeloEconomico(CATALOG, "anthropic", null)).toBeNull();
  });

  it("respects the organization's enabled models", () => {
    expect(
      escolherModeloEconomico(CATALOG, "anthropic", "claude-opus-5", ["claude-opus-5", "claude-sonnet-5"]),
    ).toBe("claude-sonnet-5");
    expect(escolherModeloEconomico(CATALOG, "anthropic", "claude-sonnet-5", ["claude-sonnet-5"])).toBeNull();
  });

  it("stays out of provider without curated catalog (routers, custom)", () => {
    const withRouter = [...CATALOG, m("openrouter", "anthropic/claude-haiku-4-5", 100, 500)];
    expect(escolherModeloEconomico(withRouter, "openrouter", "anthropic/claude-sonnet-5")).toBeNull();
  });
});

const economic = (provider: string, current: string | null) => escolherModeloEconomico(CATALOG, provider, current);

const entry = (over: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao => ({
  pontoId: "stage_classifier",
  binding: null,
  agentePublicado: { provider: "anthropic", credentialId: "cred-anthropic", model: "claude-sonnet-5" },
  modeloDeAmbiente: undefined,
  padraoDaOrganizacao: { provider: "anthropic", defaultModel: "claude-sonnet-5" },
  economicoDoProvedor: economic,
  ...over,
});

describe("precedence with the economic step", () => {
  it("legacy classifier goes to the economic one, with the SAME credential and the inherited one as a backup", () => {
    const d = decidirBinding(entry());
    expect(d).toMatchObject({
      provider: "anthropic",
      modelId: "claude-haiku-4-5",
      credentialId: "cred-anthropic",
      origem: "economico_do_provedor",
      reserva: { modelId: "claude-sonnet-5", origem: "herdado_de_quem_chamou" },
    });
  });

  it("also applies to the organization's standard (point without lending agent)", () => {
    const d = decidirBinding(entry({ agentePublicado: null }));
    expect(d.modelId).toBe("claude-haiku-4-5");
    expect(d.reserva).toEqual({ modelId: "claude-sonnet-5", origem: "padrao_da_organizacao" });
  });

  it("binding beats economic", () => {
    const d = decidirBinding(
      entry({
        binding: {
          purpose: "stage_classifier",
          provider: "anthropic",
          credential_id: null,
          model_id: "claude-opus-5",
          base_url: null,
          is_enabled: true,
        },
      }),
    );
    expect(d.modelId).toBe("claude-opus-5");
    expect(d.origem).toBe("binding");
  });

  it("ambient knob beats the economical one", () => {
    const d = decidirBinding(entry({ agentePublicado: null, modeloDeAmbiente: "claude-sonnet-5" }));
    expect(d.modelId).toBe("claude-sonnet-5");
    expect(d.origem).toBe("variavel_de_ambiente");
  });

  it("point that is NOT short classification continues in the agent model", () => {


    for (const pointId of [
      "promise_semantic",
      "checkpoint",
      "compaction",
      "intent_router",
      "followup_classify",
      "followup_decide_timing",
      "flow_validate",
    ]) {
      const d = decidirBinding(entry({ pontoId: pointId }));
      expect(d.modelId, pointId).toBe("claude-sonnet-5");
      expect(d.reserva, pointId).toBeUndefined();
    }
  });

  it("Posted agent points are never redeemed", () => {
    const d = decidirBinding(entry({ pontoId: "agent_turn" }));
    expect(d.modelId).toBe("claude-sonnet-5");
    expect(d.origem).toBe("agente_publicado");
  });

  it("without catalog (economicoDoProvedor absent) the rule is as before", () => {
    const d = decidirBinding(entry({ economicoDoProvedor: undefined }));
    expect(d.modelId).toBe("claude-sonnet-5");
    expect(d.origem).toBe("herdado_de_quem_chamou");
  });
});

// ─── the seam ────────────────────────────────────────────────────────────────

const ORG = "11111111-1111-4111-8111-111111111111";

function poolFalse(opts: { catalogo?: ModeloDoCatalogoEconomico[]; erroNoCatalogo?: boolean } = {}) {
  const inserts: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "anthropic",
              default_model: "claude-sonnet-5",
              params: {},
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_models")) {
      if (opts.erroNoCatalogo) throw new Error('relation "ai_models" does not exist');
      return { rows: opts.catalogo ?? CATALOG };
    }
    if (sql.includes("insert into llm_calls")) {
      inserts.push({ sql, params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts, query };
}

function registrySpiao(failureIn: ReadonlySet<string> = new Set(), unstableIn: ReadonlySet<string> = new Set()) {
  const calls: string[] = [];
  const factory = (provider: string) => (api_Key: string, modelId: string) => {
    calls.push(modelId);
    return {
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => {
        if (failureIn.has(modelId)) throw Object.assign(new Error(`model not found: ${modelId}`), { statusCode: 404 });
        if (unstableIn.has(modelId)) throw Object.assign(new Error("overloaded"), { statusCode: 503 });
        return {
          content: [{ type: "text", text: "ok" }],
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
  return { chamadas: calls, registry: { anthropic: factory("anthropic"), openai: factory("openai") } };
}

const cfg = { anthropicApiKey: "chave-anthropic", openaiApiKey: "chave-openai", cacheTtl: "1h" as const };

async function run(
  purpose: string,
  pool: ReturnType<typeof poolFalse>,
  failureIn?: ReadonlySet<string>,
  unstableIn?: ReadonlySet<string>,
) {
  const { registry, chamadas: calls } = registrySpiao(failureIn, unstableIn);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const r = await runModelCall(
    pool.pool,
    cfg,
    {
      tenantId: ORG,
      purpose,
      model: "claude-sonnet-5",
      llmOverride: { provider: "anthropic", credentialId: null },
      messages: [{ role: "user", content: "oi" }],
    },
    { registry, log: log as never },
  );
  return { r, chamadas: calls, log };
}

describe("seam applies the economic and has reserve", () => {
  beforeEach(() => esquecerCatalogoEconomico());

  it("the legacy classifier arrives at the factory in the economic model", async () => {
    const pool = poolFalse();
    const { r, chamadas: calls } = await run("jailbreak_detect", pool);
    expect(calls).toEqual(["claude-haiku-4-5"]);
    expect(r.origem).toBe("economico_do_provedor");
    expect(pool.inserts[0]!.params).toContain("claude-haiku-4-5");
  });

  it("the agent's shift doesn't even consult the catalog", async () => {
    const pool = poolFalse();
    const { chamadas: calls } = await run("agent_turn", pool);
    expect(calls).toEqual(["claude-sonnet-5"]);
    expect(pool.query.mock.calls.some((c: unknown[]) => String(c[0]).includes("from ai_models"))).toBe(false);
  });

  it("the economic one failed ⇒ repeats the model from before, and llm_calls records who responded", async () => {
    const pool = poolFalse();
    const { r, chamadas: calls, log } = await run("stage_classifier", pool, new Set(["claude-haiku-4-5"]));
    expect(calls).toEqual(["claude-haiku-4-5", "claude-sonnet-5"]);
    expect(r.model).toBe("claude-sonnet-5");
    expect(r.origem).toBe("herdado_de_quem_chamou");
    const success = pool.inserts.find((i) => i.sql.includes("'ok'"));
    expect(success?.params).toContain("claude-sonnet-5");
    const failure = pool.query.mock.calls.find(
      (c: unknown[]) => String(c[0]).includes("insert into llm_calls") && (c[1] as unknown[]).includes("claude-haiku-4-5"),
    );
    expect(failure?.[1]).toContain("economico_coberto_pela_reserva");
    expect(log.error).not.toHaveBeenCalled();
  });

  it("After a refusal, the organization's subsequent shifts go straight to the model as before", async () => {
    const pool = poolFalse();
    await run("stage_classifier", pool, new Set(["claude-haiku-4-5"]));
    const { chamadas: calls } = await run("jailbreak_detect", pool, new Set(["claude-haiku-4-5"]));

    expect(calls).toEqual(["claude-sonnet-5"]);
  });

  it("the reservation also failed ⇒ the error goes up (the caller decides, as before)", async () => {
    const pool = poolFalse();
    await expect(
      run("stage_classifier", pool, new Set(["claude-haiku-4-5", "claude-sonnet-5"])),
    ).rejects.toThrow(/claude-sonnet-5/);

    const ofReserve = pool.query.mock.calls.find(
      (c: unknown[]) => String(c[0]).includes("insert into llm_calls") && (c[1] as unknown[]).includes("claude-sonnet-5"),
    );
    expect(ofReserve?.[1]).toContain("herdado_de_quem_chamou");
  });

  it("provider instability (5xx) DOES NOT switch models — classifier degrades as before", async () => {
    const pool = poolFalse();
    await expect(run("jailbreak_detect", pool, undefined, new Set(["claude-haiku-4-5"]))).rejects.toThrow(
      "overloaded",
    );
    const { chamadas: calls } = await run("jailbreak_detect", pool);

    expect(calls).toEqual(["claude-haiku-4-5"]);
  });

  it("without a readable catalogue, it follows the inherited model — more expensive, never broken", async () => {
    const pool = poolFalse({ erroNoCatalogo: true });
    const { chamadas: calls, r } = await run("stage_classifier", pool);
    expect(calls).toEqual(["claude-sonnet-5"]);
    expect(r.origem).toBe("herdado_de_quem_chamou");
  });

  it("the catalog is read once and reused between calls", async () => {
    const pool = poolFalse();
    await run("stage_classifier", pool);
    await run("jailbreak_detect", pool);
    const readings = pool.query.mock.calls.filter((c: unknown[]) => String(c[0]).includes("from ai_models"));
    expect(readings).toHaveLength(1);
  });
});
