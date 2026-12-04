import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { generateText, streamText, type ModelMessage } from "ai";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import { toolPartsAsText } from "@/lib/agent-engine/agent/prune-tool-results";
import { lerLoginCodexRenovandoSeProxima } from "@/lib/ai/credenciais/login-codex";
import { createAdminClient } from "@/lib/supabase/admin";



vi.mock("ai", () => ({
  generateText: vi.fn(),
  streamText: vi.fn(),
  stepCountIs: () => () => false,
  asSchema: vi.fn(),
  tool: (t: unknown) => t,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/ai/credenciais/login-codex", () => ({


  renovarAssinaturaNoTurno: vi.fn(),
  lerLoginCodexRenovandoSeProxima: vi.fn(async () => ({
    access_token: "token-de-assinatura-de-teste",
    refresh_token: "refresh-de-teste",
    expires_at: Date.now() + 60_000,
  })),
}));

const ORG = "33333333-3333-4333-8333-333333333333";


const STREAM_TRANSCRIPT: ModelMessage[] = [
  {
    role: "assistant",
    content: [
      { type: "text", text: "Vou consultar o horário." },
      { type: "tool-call", toolCallId: "call-1", toolName: "consultar_horario", input: { data: "2026-10-09" } },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call-1",
        toolName: "consultar_horario",
        output: { type: "text", value: "aberto das 9h às 18h" },
      },
    ],
  },
  { role: "assistant", content: [{ type: "text", text: "Estamos abertos das 9h às 18h." }] },
];

function subscriptionPool() {
  const inserts: Array<{ params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "openai-assinatura",
              default_model: "gpt-5.6-luna",
              params: {},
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
      inserts.push({ params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts };
}


const registry = {
  "openai-assinatura": () => ({
    specificationVersion: "v3",
    provider: "openai-assinatura",
    modelId: "gpt-5.6-luna",
    doGenerate: async () => {
      throw new Error("SENTINELA: o ramo da assinatura usou generateText");
    },
    doStream: async () => {
      throw new Error("SENTINELA: o stream foi consumido fora do dublê");
    },
  }),
} as never;

function streamStub() {
  vi.mocked(streamText).mockReturnValue({
    text: Promise.resolve("Estamos abertos das 9h às 18h."),
    usage: Promise.resolve({
      inputTokens: 42,
      outputTokens: 7,
      totalTokens: 49,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
    response: Promise.resolve({ id: "resp-1", modelId: "gpt-5.6-luna" }),
    steps: Promise.resolve([]),
    responseMessages: Promise.resolve(STREAM_TRANSCRIPT),
    toolCalls: Promise.resolve([
      { type: "tool-call", toolCallId: "call-9", toolName: "propor_mudancas", input: { campo: "valor" } },
    ]),
  } as never);
}

async function runThroughSubscription() {
  streamStub();
  const { pool, inserts } = subscriptionPool();
  const result = await runModelCall(
    pool,
    { anthropicApiKey: "chave-ant-de-teste", openaiApiKey: "chave-openai-de-teste", cacheTtl: "1h" },
    { tenantId: ORG, purpose: "agent_preview", messages: [{ role: "user", content: "que horas abrem?" }] },
    { registry },
  );
  return { resultado: result, inserts };
}

describe("the subscription branch (#2657): the model replies AND the turn closes", () => {
  it("⭐ returns responseMessages: the transcript the engine resends at closing", async () => {
    const { resultado: result, inserts } = await runThroughSubscription();

    expect(vi.mocked(streamText)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generateText)).not.toHaveBeenCalled();


    expect(vi.mocked(lerLoginCodexRenovandoSeProxima)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledTimes(1);
    expect(inserts, "a chamada nem gravou llm_calls — não foi pela assinatura").toHaveLength(1);



    expect(result.result.responseMessages).toBeDefined();
    expect(result.result.responseMessages).toEqual(STREAM_TRANSCRIPT);
  });

  it("the transcript passes through the closing call without 'e is not iterable'", async () => {
    const { resultado: result } = await runThroughSubscription();

    const closing = toolPartsAsText(result.result.responseMessages);
    expect(closing.map((m) => m.role)).toEqual(["assistant", "assistant"]);
    expect(JSON.stringify(closing)).toContain("consultar_horario");
    expect(JSON.stringify(closing)).toContain("aberto das 9h às 18h");
  });

  it("stream text and usage arrive intact: adding the field did not lose the rest", async () => {
    const { resultado: result } = await runThroughSubscription();
    expect(result.result.text).toBe("Estamos abertos das 9h às 18h.");
    expect(result.usage).toMatchObject({ inputTokens: 42, outputTokens: 7 });
    expect(result.provider).toBe("openai-assinatura");
  });

  it("returns toolCalls: callers requesting ONE tool (proposals, conversation value) read the top field", async () => {


    const { resultado: result } = await runThroughSubscription();
    const call = result.result.toolCalls?.find((c) => c.toolName === "propor_mudancas");
    expect(call?.input).toEqual({ campo: "valor" });
  });
});

function anthropicPool(provider = "anthropic", model = "claude-sonnet-5", endpointBaseUrl?: string) {
  const inserts: Array<{ params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {

    if (endpointBaseUrl !== undefined && sql.includes("from ai_purpose_bindings")) {
      return {
        rows: [{ purpose: "agent_turn", provider, credential_id: null, model_id: model, base_url: endpointBaseUrl, is_enabled: true }],
      };
    }
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider,
              default_model: model,
              params: {},
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }
    if (sql.includes("insert into llm_calls")) {
      inserts.push({ params });
      return { rows: [{ id: "call-2" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts };
}

const anthropicRegistry = {
  anthropic: () => ({
    specificationVersion: "v3",
    provider: "anthropic.messages",
    modelId: "claude-sonnet-5",
    doGenerate: async () => {
      throw new Error("SENTINELA: o dublê do generateText não foi usado");
    },
    doStream: async () => {
      throw new Error("SENTINELA: stream fora do dublê");
    },
  }),
} as never;


function generateTextStub(steps: Array<{ cincoMin: number; umaHora: number } | null>, recorded: number) {
  vi.mocked(generateText).mockResolvedValue({
    text: "Estamos abertos das 9h às 18h.",
    usage: {
      inputTokens: 1_000_000,
      outputTokens: 0,
      totalTokens: 1_000_000,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: recorded },
    },
    response: { id: "resp-2", modelId: "claude-sonnet-5" },
    steps: steps.map((p) => ({
      usage: {
        raw: p
          ? { cache_creation: { ephemeral_5m_input_tokens: p.cincoMin, ephemeral_1h_input_tokens: p.umaHora } }
          : { input_tokens: 10 },
      },
    })),
    responseMessages: [],
    toolCalls: [],
    finishReason: "stop",
  } as never);
}

async function runThroughAnthropic(steps: Array<{ cincoMin: number; umaHora: number } | null>, recorded = 1_000_000) {
  generateTextStub(steps, recorded);
  const { pool, inserts } = anthropicPool();
  const result = await runModelCall(
    pool,
    { anthropicApiKey: "chave-ant-de-teste", cacheTtl: "1h" },
    { tenantId: ORG, purpose: "agent_preview", messages: [{ role: "user", content: "que horas abrem?" }] },
    { registry: anthropicRegistry },
  );

  return { resultado: result, custoGravado: inserts[0]?.params[11] };
}

describe("recorded cost reads the Anthropic cache-write split", () => {
  it("⭐ 800 thousand at 5 min and 200 thousand at 1 h across two steps: each at its rate with knob 1h", async () => {
    const { resultado: result, custoGravado: recordedCost } = await runThroughAnthropic([
      { cincoMin: 500_000, umaHora: 200_000 },
      { cincoMin: 300_000, umaHora: 0 },
    ]);
    expect(vi.mocked(generateText)).toHaveBeenCalled();


    expect(result.costCents).toBeCloseTo(280, 6);
    expect(recordedCost).toBeCloseTo(280, 6);
  });

  it("without any step split, the knob applies to the entire write (previous behavior)", async () => {

    const { resultado: result } = await runThroughAnthropic([null]);
    expect(result.costCents).toBeCloseTo(400, 6);
  });
});

describe("Terra records actual cost per seam step", () => {
  it("does not mistake tool-loop totals for long context and preserves raw cache", async () => {
    const step = {inputTokens:200_000,outputTokens:0,inputTokenDetails:{cacheReadTokens:100_000,cacheWriteTokens:0},raw:{input_tokens_details:{cached_tokens:100_000,cache_write_tokens:100_000}}};
    vi.mocked(generateText).mockResolvedValue({text:"ok",usage:{inputTokens:400_000,outputTokens:0,inputTokenDetails:{cacheReadTokens:200_000,cacheWriteTokens:0}},steps:[{usage:step},{usage:step}],response:{id:"terra-test",modelId:"gpt-6.1-terra"},responseMessages:[],toolCalls:[],finishReason:"stop"} as never);
    const {pool,inserts}=anthropicPool("openai","gpt-6.1-terra");
    const result = await runModelCall(pool,{openaiApiKey:"sk-de-teste",cacheTtl:"1h"},{tenantId:ORG,purpose:"agent_preview",messages:[{role:"user",content:"oi"}]},{registry:{openai:()=>({modelId:"gpt-6.1-terra",provider:"openai.responses",specificationVersion:"v3"})} as never});
    expect(result.costCents).toBeCloseTo(26);
    expect(inserts[0]?.params[11]).toBeCloseTo(26);
  });
});

const AGENT = "44444444-4444-4444-8444-444444444444";

function recordingRegistry() {
  const factory = vi.fn((...args: unknown[]) => ({
    specificationVersion: "v3",
    provider: "openai.chat",
    modelId: String(args[1]),
    doGenerate: async () => {
      throw new Error("SENTINELA: o dublê do generateText não foi usado");
    },
    doStream: async () => {
      throw new Error("SENTINELA: stream fora do dublê");
    },
  }));
  return { fabrica: factory, registry: { openrouter: factory, openai: factory } as never };
}


function openRouterGenerateText(costs: Array<number | null>, textBody = false) {
  const body = (cost: number | null) => {
    const json = {
      provider: "Anthropic",
      usage: cost === null ? { prompt_tokens: 10 } : { prompt_tokens: 10, cost, is_byok: false },
    };
    return textBody ? JSON.stringify(json) : json;
  };
  vi.mocked(generateText).mockResolvedValue({
    text: "ok",
    usage: {
      inputTokens: 1_000_000,
      outputTokens: 0,
      totalTokens: 1_000_000,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
    response: { id: "resp-or", modelId: "anthropic/claude-sonnet-5", body: body(costs.at(-1) ?? null) },
    steps: costs.map((c) => ({ usage: {}, response: { body: body(c) } })),
    responseMessages: [],
    toolCalls: [],
    finishReason: "stop",
  } as never);
}

async function runThroughOpenRouter(opts: {
  provider?: string;
  model?: string;
  purpose?: string;
  maxSteps?: number;
  custos?: Array<number | null>;
  baseUrlDoPonto?: string;
  corpoEmTexto?: boolean;
} = {}) {
  openRouterGenerateText(opts.custos ?? [0.0123, 0.0007], opts.corpoEmTexto);
  const { pool, inserts } = anthropicPool(
    opts.provider ?? "openrouter",
    opts.model ?? "anthropic/claude-sonnet-5",
    opts.baseUrlDoPonto,
  );
  const { fabrica: factory, registry } = recordingRegistry();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const result = await runModelCall(
    pool,
    { openrouterApiKey: "sk-or-teste", openaiApiKey: "sk-teste", cacheTtl: "1h" },
    {
      tenantId: ORG,
      agentId: AGENT,
      purpose: (opts.purpose ?? "agent_turn") as never,
      messages: [{ role: "user", content: "oi" }],
      ...(opts.maxSteps !== undefined ? { maxSteps: opts.maxSteps } : {}),
    },


    { registry, log: log as never, agora: new Date("2026-10-01T00:00:00Z") },
  );
  const call = vi.mocked(generateText).mock.lastCall?.[0] as Record<string, unknown> | undefined;
  return { resultado: result, inserts, fabrica: factory, chamada: call, log };
}

describe("the seam and official OpenRouter (T7)", () => {
  it("⭐ the factory receives call cache and generateText requests the response body", async () => {
    const { fabrica: factory, chamada: call } = await runThroughOpenRouter({ maxSteps: 5 });
    const args = factory.mock.lastCall ?? [];
    expect(args.slice(0, 3)).toEqual(["sk-or-teste", "anthropic/claude-sonnet-5", undefined]);
    expect(args[3]).toEqual({ ttl: "1h", cauda: true, sessao: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(call?.include).toEqual({ responseBody: true });

    expect((call?.providerOptions as Record<string, unknown> | undefined)?.openai).toBeUndefined();
  });

  it("without a loop, no tail is sent; the session is a stable hash that changes with purpose", async () => {
    const a = (await runThroughOpenRouter()).fabrica.mock.lastCall?.[3] as { cauda: boolean; sessao: string };
    const b = (await runThroughOpenRouter()).fabrica.mock.lastCall?.[3] as { sessao: string };
    const c = (await runThroughOpenRouter({ purpose: "agent_preview" })).fabrica.mock.lastCall?.[3] as { sessao: string };
    expect(a.cauda).toBe(false);
    expect(a.sessao).toBe(b.sessao);
    expect(c.sessao).not.toBe(a.sessao);
    expect(a.sessao).not.toContain(ORG.replace(/-/g, "").slice(0, 8));
  });

  it("direct OpenAI does not request the response body", async () => {
    const { chamada: call } = await runThroughOpenRouter({ provider: "openai", model: "gpt-6.1-terra" });
    expect(call).toBeDefined();
    expect(call?.include).toBeUndefined();
  });

  it("both decisions read the SAME call address (source code)", () => {
    const source = readFileSync("lib/agent-engine/edge/llm/run-model-call.ts", "utf8");
    expect(source).toContain("fabrica(cfgUsada.apiKey, model, baseUrlDaChamada,");
    expect(source).toContain("corpoDaOpenRouterNoResultado(cfgUsada.provider, baseUrlDaChamada)");
  });
});

describe("recorded OpenRouter cost matches its charge (T8)", () => {
  it("⭐ sums step usage.cost in cents and logs the origin", async () => {
    const { resultado: result, inserts, log } = await runThroughOpenRouter({ maxSteps: 5 });
    expect(result.costCents).toBeCloseTo(1.3, 6);
    expect(inserts[0]?.params[11]).toBeCloseTo(1.3, 6);
    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída")?.[1];
    expect(completed).toMatchObject({ custo_origem: "informado_pelo_provedor", provedor_de_origem: "Anthropic" });
  });

  it("JSON text body: cost and upstream provider are read the same way", async () => {
    const { resultado: result, log } = await runThroughOpenRouter({ maxSteps: 5, corpoEmTexto: true });
    expect(result.costCents).toBeCloseTo(1.3, 6);
    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída")?.[1];
    expect(completed).toMatchObject({ custo_origem: "informado_pelo_provedor", provedor_de_origem: "Anthropic" });
  });

  it("an operator gateway registered as openrouter does not report its own cost: uses the table", async () => {
    const gateway = "https://meu-gateway.exemplo/v1";
    const { resultado: result, inserts, fabrica: factory, chamada: call, log } = await runThroughOpenRouter({ baseUrlDoPonto: gateway, custos: [0, 0] });
    expect(factory.mock.lastCall?.[2], "controle: a chamada foi ao gateway").toBe(gateway);
    expect(call?.include).toBeUndefined();
    const table = costCents(
      "anthropic/claude-sonnet-5",
      { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      "1h",
    );
    expect(table).toBeGreaterThan(0);
    expect(result.costCents).toBeCloseTo(table!, 6);
    expect(inserts[0]?.params[11]).toBeCloseTo(table!, 6);
    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída")?.[1];
    expect(completed).not.toHaveProperty("custo_origem");
  });

  it("reported cost reads the address of the call that RAN (source code)", () => {
    const source = readFileSync("lib/agent-engine/edge/llm/run-model-call.ts", "utf8");
    expect(source).toContain("baseUrlDaChamadaEfetiva = baseUrlDaChamada;");
    expect(source).toMatch(
      /config\.provider === 'openrouter' && ehOpenRouterOficial\(baseUrlDaChamadaEfetiva\)\s*\?\s*custoInformadoPeloOpenRouter\(result\)/,
    );
  });

  it("a step without usage.cost uses the table as before, without custo_origem", async () => {
    const { resultado: result, log } = await runThroughOpenRouter({ custos: [0.0123, null] });
    const table = costCents(
      "anthropic/claude-sonnet-5",
      { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      "1h",
    );
    expect(table).not.toBeNull();
    expect(result.costCents).toBeCloseTo(table!, 6);
    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída")?.[1];
    expect(completed).not.toHaveProperty("custo_origem");
  });
});
