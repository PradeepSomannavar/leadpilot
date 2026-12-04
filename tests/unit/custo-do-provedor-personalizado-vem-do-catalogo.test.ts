import { beforeEach, describe, expect, it, vi } from "vitest";



vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: () => Buffer.from(""),
  decryptKey: () => "chave-da-empresa",
}));



vi.mock("ai", () => ({
  generateText: vi.fn(async () => ({
    text: "ok",
    usage: {
      inputTokens: 2_000_000,
      outputTokens: 1_000_000,
      inputTokenDetails: { noCacheTokens: 2_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  })),
  streamText: vi.fn(),
  stepCountIs: () => () => false,

  asSchema: vi.fn(),
  tool: (t: unknown) => t,
}));

import { _esquecerPrecosDoCatalogoParaTestes } from "@/lib/agent-engine/edge/llm/pricing-do-catalogo";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const ORG = "11111111-1111-4111-8111-111111111111";
const TEMPLATE = "openai/gpt-oss-120b";
const ADDRESS_DO_GROQ = "https://api.groq.com/openai/v1";

const BEFORE_DEADLINE = new Date("2026-09-20T00:00:00.000Z");

interface RowOfPrice {
  id: string;
  provider: string | null;
  entrada: number | null;
  saida: number | null;
  origem: "catalogo" | "tabela_de_preco";
}


const PRICE_DO_GPT_OSS: RowOfPrice = {
  id: TEMPLATE,
  provider: "openrouter",
  entrada: 15,
  saida: 60,
  origem: "catalogo",
};

function poolFalse(rowsOfPrice: RowOfPrice[] = [], opts: { precoFalha?: boolean } = {}) {
  const inserts: unknown[][] = [];
  const queries: string[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push(sql);
    if (sql.includes("candidatos_de_preco")) {
      if (opts.precoFalha) throw new Error('relation "ai_models" does not exist');
      const ids = new Set((params[0] as string[] | undefined) ?? []);
      return { rows: rowsOfPrice.filter((l) => ids.has(l.id)) };
    }
    if (sql.includes("insert into llm_calls")) {
      inserts.push(params);
      return { rows: [{ id: "call-1" }] };
    }
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "custom",
              default_model: TEMPLATE,
              params: {},
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings")) return { rows: [] };

    if (sql.includes("base_url")) return { rows: [{ base_url: ADDRESS_DO_GROQ }] };
    if (sql.includes("api_key_encrypted")) {
      return {
        rows: [{ id: "cred-1", api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" }],
      };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts, consultas: queries };
}


function registrySpy() {
  const calls: Array<{ provider: string; modelId: string; baseUrl: string | undefined }> = [];
  const factory = (provider: string) => (apiKey: unknown, modelId: string, baseUrl?: string) => {
    calls.push({ provider, modelId, baseUrl });
    return {
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => {
        throw new Error("SENTINELA: o seam usou o SDK de verdade em vez do dublê");
      },
    } as never;
  };
  return {
    chamadas: calls,
    registry: {
      custom: factory("custom"),
      anthropic: factory("anthropic"),
      openai: factory("openai"),
    },
  };
}

function logSpy() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger & {
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
}

const cfg = { cacheTtl: "1h" as const };

async function run(opts: { linhasDePreco?: RowOfPrice[]; modelo?: string } = {}) {
  const { pool, inserts, consultas: queries } = poolFalse(opts.linhasDePreco);
  const { registry, chamadas: calls } = registrySpy();
  const log = logSpy();
  const result = await runModelCall(
    pool,
    cfg,
    {
      tenantId: ORG,
      purpose: "checkpoint",
      messages: [{ role: "user", content: "oi" }],
      ...(opts.modelo !== undefined ? { model: opts.modelo } : {}),
    },
    { registry, log, agora: BEFORE_DEADLINE },
  );
  return { resultado: result, inserts, consultas: queries, chamadas: calls, log };
}


const costRecorded = (inserts: unknown[][]) => inserts[0]![11] as number | null;

const consultedOpreco = (queries: string[]) =>
  queries.some((sql) => sql.includes("candidatos_de_preco"));

beforeEach(() => _esquecerPrecosDoCatalogoParaTestes());

describe("🔴 #3013 — personalized provider with price in the installation catalog", () => {
  it("the call recorded `cost_cents` CALCULATED — is no longer null", async () => {
    const { resultado: result, inserts, chamadas: calls } = await run({ linhasDePreco: [PRICE_DO_GPT_OSS] });



    expect(calls).toEqual([{ provider: "custom", modelId: TEMPLATE, baseUrl: ADDRESS_DO_GROQ }]);
    expect(inserts).toHaveLength(1);


    expect(costRecorded(inserts)).not.toBeNull();


    expect(costRecorded(inserts)).toBeCloseTo(90, 9);

    expect(result.costCents).toBeCloseTo(90, 9);
  });

  it("the log says WHERE the price came from, and the silent zero does not return", async () => {
    const { log } = await run({ linhasDePreco: [PRICE_DO_GPT_OSS] });

    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída");
    expect(completed).toBeDefined();
    expect(completed![1]).toMatchObject({ cost_cents: 90, custo_origem: "catalogo_da_instalacao" });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("when the line only exists in ai_pricing, the cost is also calculated", async () => {
    const { inserts } = await run({
      linhasDePreco: [{ ...PRICE_DO_GPT_OSS, provider: null, origem: "tabela_de_preco" }],
    });
    expect(costRecorded(inserts)).toBeCloseTo(90, 9);
  });
});

describe("negative control by seam — id without price in any table", () => {
  it("writes null (never a made-up number) and reports it in the log", async () => {
    const { inserts, log } = await run({
      modelo: "provedor-x/modelo-que-nao-existe",
      linhasDePreco: [PRICE_DO_GPT_OSS],
    });

    expect(costRecorded(inserts)).toBeNull();
    expect(typeof costRecorded(inserts)).not.toBe("number");


    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toContain("sem preço");
    expect(log.warn.mock.calls[0]![1]).toEqual({
      provider: "custom",
      model: "provedor-x/modelo-que-nao-existe",
    });



    const completed = log.info.mock.calls.find(([msg]) => msg === "llm: chamada concluída");
    expect(completed![1]).toMatchObject({ cost_cents: null });
    expect((completed![1] as Record<string, unknown>).custo_origem).toBeUndefined();
  });

  it("bank down in price does not bring down the shift: the answer comes out, the cost becomes unknown again", async () => {

    const { pool, inserts, consultas: queries } = poolFalse([PRICE_DO_GPT_OSS], { precoFalha: true });
    const { registry } = registrySpy();
    const log = logSpy();

    const result = await runModelCall(
      pool,
      cfg,
      { tenantId: ORG, purpose: "checkpoint", messages: [{ role: "user", content: "oi" }] },
      { registry, log, agora: BEFORE_DEADLINE },
    );

    expect(result.costCents).toBeNull();
    expect(inserts).toHaveLength(1);

    expect(consultedOpreco(queries)).toBe(true);
  });
});

describe("reciprocal — the model that the engine ALREADY knows how to charge does not pass through the bank", () => {
  it("claude-haiku-5-5 records the same cost as before, without an additional consultation", async () => {
    const { inserts, consultas: queries, resultado: result } = await run({
      modelo: "claude-haiku-5-5",

      linhasDePreco: [{ ...PRICE_DO_GPT_OSS, id: "claude-haiku-5-5", entrada: 9999, saida: 9999 }],
    });


    expect(costRecorded(inserts)).toBeCloseTo(70, 9);
    expect(result.costCents).toBeCloseTo(70, 9);
    expect(consultedOpreco(queries)).toBe(false);
  });
});
