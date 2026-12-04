import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type * as ModuloAi from "ai";

vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: () => Buffer.from(""),
  decryptKey: () => "chave-da-empresa",
}));



vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof ModuloAi>()),
  generateText: vi.fn(async () => ({
    text: "ok",
    usage: {
      inputTokens: 2100,
      outputTokens: 50,
      inputTokenDetails: { noCacheTokens: 2100, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
    steps: [
      { usage: { inputTokens: 1000, outputTokens: 30 } },
      { usage: { inputTokens: 1100, outputTokens: 20 } },
    ],
  })),
}));

import { jsonSchema, tool, type ToolSet } from "ai";

import { _esquecerPrecosDoCatalogoParaTestes } from "@/lib/agent-engine/edge/llm/pricing-do-catalogo";
import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import { stablePrefixHash } from "@/lib/agent-engine/edge/llm/stable-prefix";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const ORG = "11111111-1111-4111-8111-111111111111";
const TEMPLATE = "claude-haiku-5-5";
const SISTEMA = "sou o sistema do teste";
const BEFORE_DEADLINE = new Date("2026-09-20T00:00:00.000Z");
const RUN_OF_PREVIEW = "22222222-2222-4222-8222-222222222222";

function poolFalse() {
  const inserts: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("insert into llm_calls")) {
      inserts.push(params);
      return { rows: [{ id: "call-1" }] };
    }
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: { provider: "custom", default_model: TEMPLATE, params: {}, enabled_models: [], monthly_budget_cents: null },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings")) return { rows: [] };
    if (sql.includes("base_url")) return { rows: [{ base_url: "https://api.groq.com/openai/v1" }] };
    if (sql.includes("api_key_encrypted")) {
      return { rows: [{ id: "cred-1", api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts };
}

function registry() {
  const factory = (provider: string) => (api_Key: unknown, modelId: string) =>
    ({
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => {
        throw new Error("SENTINELA: o seam usou o SDK de verdade em vez do dublê");
      },
    }) as never;
  return { custom: factory("custom"), anthropic: factory("anthropic"), openai: factory("openai") };
}

function logSpy() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger & {
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
}

async function run(tools: ToolSet, schemaWithoutPattern?: boolean, previewRunId?: string) {
  const { pool, inserts } = poolFalse();
  const log = logSpy();
  const result = await runModelCall(
    pool,
    { cacheTtl: "1h", ...(schemaWithoutPattern === undefined ? {} : { esquemaSemPadrao: schemaWithoutPattern }) },
    {
      tenantId: ORG,
      purpose: "checkpoint",
      system: SISTEMA,
      messages: [{ role: "user", content: "oi" }],
      tools,
      ...(previewRunId === undefined ? {} : { previewRunId }),
    },
    { registry: registry(), log, agora: BEFORE_DEADLINE },
  );
  return { resultado: result, params: inserts[0]!, inserts, log };
}

beforeEach(() => _esquecerPrecosDoCatalogoParaTestes());

describe("llm_calls records steps and order composition", () => {
  it("the seven new parameters arrive at INSERT, and the cost remains where it was", async () => {
    const { params, inserts, resultado: result } = await run({
      buscar: tool({ description: "Busca no catálogo.", inputSchema: z.object({ q: z.string() }) }),
    });

    expect(inserts).toHaveLength(1);
    expect(params).toHaveLength(23);
    expect(params[15]).toBe(2);
    expect(params[16]).toBe(1000);
    expect(params[17]).toBe(SISTEMA.length);
    expect(params[18] as number).toBeGreaterThan(0);
    expect(params[19]).toBe("oi".length);
    expect(params[20]).toBe(0);
    expect(params[21]).toMatch(/^[0-9a-f]{64}$/);
    expect(params[22]).toBeNull();


    expect(params[7]).toBe(2100);
    const expected = costCents(TEMPLATE, { inputTokens: 2100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(params[11]).toBeCloseTo(expected!, 9);
    expect(result.costCents).toBeCloseTo(expected!, 9);
  });

  it("the preview run costs $23 — it’s the link to the test question and answer", async () => {
    const { params } = await run({}, undefined, RUN_OF_PREVIEW);
    expect(params).toHaveLength(23);
    expect(params[22]).toBe(RUN_OF_PREVIEW);

    expect(params[7]).toBe(2100);
    expect(params[15]).toBe(2);
    expect(params[21]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the prefix_hash is that of the scheme that went to wire: with the knob on, that of the lean scheme", async () => {
    const tools = { ver: tool({ description: "Lê um lead.", inputSchema: z.object({ lead_id: z.string().uuid() }) }) };
    const { params } = await run(tools, true);
    expect(params[21]).toBe(await stablePrefixHash({ system: SISTEMA, tools, esquemaSemPadrao: true }));
    expect(params[21]).not.toBe(await stablePrefixHash({ system: SISTEMA, tools, esquemaSemPadrao: false }));
  });

  it("measurement that fails becomes a null column with a warning — the call closes `ok` and the INSERT exits", async () => {
    const { params, inserts, log } = await run({
      quebrada: tool({
        description: "Schema que estoura ao ser lido.",
        inputSchema: jsonSchema(() => {
          throw new Error("x");
        }),
      }),
    });

    expect(inserts).toHaveLength(1);
    expect(params[15]).toBe(2);
    expect(params[16]).toBe(1000);
    expect(params.slice(17, 22)).toEqual([null, null, null, null, null]);
    expect(log.warn).toHaveBeenCalledWith(
      "llm: composição do pedido não medida",
      expect.objectContaining({ organization_id: ORG, purpose: "checkpoint" }),
    );
  });

  it("the call log takes steps and input from the 1st step — just numbers", async () => {
    const { log } = await run({});
    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída");
    expect(completed![1]).toMatchObject({ passos: 2, entrada_do_primeiro_passo: 1000 });
  });
});
