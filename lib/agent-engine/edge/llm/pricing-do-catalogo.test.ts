import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "../../obs/logger";
import { costCents, precoDoModelo, type TokenUsage } from "./pricing";
import {
  _esquecerPrecosDoCatalogoParaTestes,
  candidatosDeId,
  custoComPrecoDaInstalacao,
  custoDoModeloForaDoMotor,
  precoDaInstalacao,
} from "./pricing-do-catalogo";


const USAGE: TokenUsage = {
  inputTokens: 12_000,
  outputTokens: 300,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};


const ONE_MILLION: TokenUsage = {
  inputTokens: 1_000_000,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

interface FakeRow {
  id: string;
  provider: string | null;
  entrada: number | null;
  saida: number | null;
  origem: "catalogo" | "tabela_de_preco";
}

function fakeDatabase(rows: FakeRow[] = []) {
  const queries: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (!sql.includes("candidatos_de_preco")) return { rows: [] };
    queries.push(params);
    const ids = new Set((params[0] as string[] | undefined) ?? []);
    return { rows: rows.filter((l) => ids.has(l.id)) };
  });
  return { db: { query } as never, consultas: queries, query };
}


const GPT_OSS_ROW: FakeRow = {
  id: "openai/gpt-oss-120b",
  provider: "openrouter",
  entrada: 15,
  saida: 60,
  origem: "catalogo",
};

function logSpy(): Logger & { warn: ReturnType<typeof vi.fn> } {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger & {
    warn: ReturnType<typeof vi.fn>;
  };
}

beforeEach(() => _esquecerPrecosDoCatalogoParaTestes());

describe("#3013 premise: the engine static table does not know gpt-oss", () => {
  it("the custom provider id remains outside the static table", () => {
    expect(precoDoModelo("openai/gpt-oss-120b")).toBeUndefined();
    expect(costCents("openai/gpt-oss-120b", USAGE, "1h")).toBeNull();
  });

  it("the gpt-oss price was NOT guessed into pricing.ts", () => {
    const source = readFileSync(
      join(process.cwd(), "lib", "agent-engine", "edge", "llm", "pricing.ts"),
      "utf8",
    );
    expect(source).not.toContain("gpt-oss");
  });
});

describe("🔴 #3013 — custom provider cost through the INSTALLATION catalog", () => {
  it("with a database price row, the call stops recording null cost", async () => {
    const { db } = fakeDatabase([GPT_OSS_ROW]);

    const cost = await custoDoModeloForaDoMotor(db, {
      model: "openai/gpt-oss-120b",
      provider: "custom",
      usage: USAGE,
    });


    expect(cost).not.toBeNull();


    expect(cost).toBeCloseTo((12_000 * 15 + 300 * 60) / 1_000_000, 12);
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeLessThan(0.2);
  });

  it("reads the two rates separately: swapping input and output fails", async () => {
    const { db } = fakeDatabase([GPT_OSS_ROW]);
    const price = await precoDaInstalacao(db, "openai/gpt-oss-120b", "custom");

    expect(price).toEqual({
      entradaCentsPorMilhao: 15,
      saidaCentsPorMilhao: 60,
      origem: "catalogo",
    });


    expect(custoComPrecoDaInstalacao(price!, ONE_MILLION)).toBeCloseTo(15, 12);
    expect(
      custoComPrecoDaInstalacao(price!, { ...ONE_MILLION, inputTokens: 0, outputTokens: 1_000_000 }),
    ).toBeCloseTo(60, 12);
  });

  it("an ai_pricing row without a catalog also resolves: the table measured by the owner", async () => {
    const { db } = fakeDatabase([{ ...GPT_OSS_ROW, provider: null, origem: "tabela_de_preco" }]);

    const price = await precoDaInstalacao(db, "openai/gpt-oss-120b", "custom");
    expect(price).toMatchObject({
      entradaCentsPorMilhao: 15,
      saidaCentsPorMilhao: 60,
      origem: "tabela_de_preco",
    });
    expect(
      await custoDoModeloForaDoMotor(db, {
        model: "openai/gpt-oss-120b",
        provider: "custom",
        usage: USAGE,
      }),
    ).toBeGreaterThan(0);
  });

  it("the LIVE catalog row overrides the ai_pricing copy when both exist", async () => {
    const { db } = fakeDatabase([
      { ...GPT_OSS_ROW, entrada: 15, saida: 60, origem: "catalogo" },
      { ...GPT_OSS_ROW, provider: null, entrada: 99, saida: 999, origem: "tabela_de_preco" },
    ]);

    expect(await precoDaInstalacao(db, "openai/gpt-oss-120b", "custom")).toMatchObject({
      entradaCentsPorMilhao: 15,
      saidaCentsPorMilhao: 60,
      origem: "catalogo",
    });
  });

  it("the call provider disambiguates the SAME id across two catalog providers", async () => {
    const two = fakeDatabase([
      { ...GPT_OSS_ROW, provider: "openrouter", entrada: 15, saida: 60 },
      { ...GPT_OSS_ROW, provider: "requesty", entrada: 10, saida: 50 },
    ]);
    expect(await precoDaInstalacao(two.db, "openai/gpt-oss-120b", "requesty")).toMatchObject({
      entradaCentsPorMilhao: 10,
    });



    const withoutOwner = await precoDaInstalacao(two.db, "openai/gpt-oss-120b", "custom");
    expect(withoutOwner).toMatchObject({ entradaCentsPorMilhao: 15 });
    _esquecerPrecosDoCatalogoParaTestes();
    expect(await precoDaInstalacao(two.db, "openai/gpt-oss-120b", "custom")).toEqual(withoutOwner);
  });
});

describe("negative control: an id without a price still has no invented price", () => {
  it("an id absent from all tables returns null, not a number", async () => {
    const { db } = fakeDatabase([GPT_OSS_ROW]);

    const cost = await custoDoModeloForaDoMotor(db, {
      model: "provedor-x/modelo-que-nao-existe",
      provider: "custom",
      usage: USAGE,
    });

    expect(cost).toBeNull();
    expect(typeof cost).not.toBe("number");
  });

  it("the database KNOWS the id but has no price (both rates null): null, never 0", async () => {
    const { db } = fakeDatabase([{ ...GPT_OSS_ROW, entrada: null, saida: null }]);



    expect(
      await custoDoModeloForaDoMotor(db, {
        model: "openai/gpt-oss-120b",
        provider: "custom",
        usage: USAGE,
      }),
    ).toBeNull();
  });

  it("0/0 is REALLY free and stays 0, not unknown", async () => {
    const { db } = fakeDatabase([{ ...GPT_OSS_ROW, entrada: 0, saida: 0 }]);
    expect(
      await custoDoModeloForaDoMotor(db, {
        model: "openai/gpt-oss-120b",
        provider: "custom",
        usage: USAGE,
      }),
    ).toBe(0);
  });

  it("a failed read does not crash an already paid call: null, no exception", async () => {
    const query = vi.fn(async () => {
      throw new Error('relation "ai_models" does not exist');
    });
    const cost = await custoDoModeloForaDoMotor({ query } as never, {
      model: "openai/gpt-oss-120b",
      provider: "custom",
      usage: USAGE,
    });
    expect(cost).toBeNull();
  });

  it("read failure is REPORTED as failure, not missing price, and is not memoized", async () => {
    let fail = true;
    const query = vi.fn(async (_sql: string, params: unknown[] = []) => {
      if (fail) throw new Error("connection terminated unexpectedly");
      const ids = new Set((params[0] as string[] | undefined) ?? []);
      return { rows: [GPT_OSS_ROW].filter((l) => ids.has(l.id)) };
    });
    const log = logSpy();
    const input = { model: "openai/gpt-oss-120b", provider: "custom", usage: USAGE, log };

    expect(await custoDoModeloForaDoMotor({ query } as never, input)).toBeNull();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toContain("leitura do preço do catálogo falhou");
    expect(log.warn.mock.calls[0]![1]).toMatchObject({
      provider: "custom",
      model: "openai/gpt-oss-120b",
      erro: "connection terminated unexpectedly",
    });



    fail = false;
    expect(await custoDoModeloForaDoMotor({ query } as never, input)).not.toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("the query takes ONE parameter: SQL only references $1 and Postgres rejects extra binds", async () => {
    const { db, consultas: queries } = fakeDatabase([GPT_OSS_ROW]);
    await precoDaInstalacao(db, "openai/gpt-oss-120b", "custom");
    expect(queries).toHaveLength(1);
    expect(queries[0]).toHaveLength(1);
  });
});

describe("the null is no longer SILENT: warns once per (provider, model)", () => {
  it("warns without repeating the same warning on every turn call", async () => {
    const { db } = fakeDatabase([]);
    const log = logSpy();

    for (let i = 0; i < 3; i++) {
      await custoDoModeloForaDoMotor(db, {
        model: "provedor-x/desconhecido",
        provider: "custom",
        usage: USAGE,
        log,
      });
    }

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![1]).toEqual({
      provider: "custom",
      model: "provedor-x/desconhecido",
    });
  });

  it("with a resolved price, no warning", async () => {
    const { db } = fakeDatabase([GPT_OSS_ROW]);
    const log = logSpy();
    await custoDoModeloForaDoMotor(db, {
      model: "openai/gpt-oss-120b",
      provider: "custom",
      usage: USAGE,
      log,
    });
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe("engine id tolerances apply to the database query", () => {
  it("a date suffix and `provider/` prefix find the same row", async () => {
    const { db } = fakeDatabase([GPT_OSS_ROW]);
    const expected = {
      entradaCentsPorMilhao: 15,
      saidaCentsPorMilhao: 60,
      origem: "catalogo" as const,
    };


    expect(await precoDaInstalacao(db, "openai/gpt-oss-120b-20250805", "custom")).toEqual(expected);
    _esquecerPrecosDoCatalogoParaTestes();

    const withoutPrefix = fakeDatabase([{ ...GPT_OSS_ROW, id: "gpt-oss-120b" } as FakeRow]);
    expect(await precoDaInstalacao(withoutPrefix.db, "openai/gpt-oss-120b", "custom")).toEqual(
      expected,
    );
  });

  it("candidate order starts with the EXACT id", () => {
    expect(candidatosDeId("openai/gpt-oss-120b-20250805")).toEqual([
      "openai/gpt-oss-120b-20250805",
      "openai/gpt-oss-120b",
      "gpt-oss-120b-20250805",
      "gpt-oss-120b",
    ]);
  });

  it("variants replacing DOTS with hyphens come LAST without losing existing variants", () => {
    expect(candidatosDeId("anthropic/claude-haiku-5.5")).toEqual([
      "anthropic/claude-haiku-5.5",
      "claude-haiku-5.5",
      "claude-haiku-5-5",
      "anthropic/claude-haiku-5-5",
    ]);

    expect(candidatosDeId("anthropic/claude-haiku-4.5-20251001")).toEqual([
      "anthropic/claude-haiku-4.5-20251001",
      "anthropic/claude-haiku-4.5",
      "claude-haiku-4.5-20251001",
      "claude-haiku-4.5",
      "claude-haiku-4-5-20251001",
      "claude-haiku-4-5",
      "anthropic/claude-haiku-4-5-20251001",
    ]);
  });

  it("an id with DOTS finds the catalog row stored with hyphens", async () => {

    const haikuRow: FakeRow = {
      id: "claude-haiku-5-5",
      provider: "openrouter",
      entrada: 10,
      saida: 50,
      origem: "catalogo",
    };
    expect(candidatosDeId("anthropic/claude-haiku-5.5")).toContain("claude-haiku-5-5");
    const { db } = fakeDatabase([haikuRow]);
    expect(await precoDaInstalacao(db, "anthropic/claude-haiku-5.5", "openrouter")).toEqual({
      entradaCentsPorMilhao: 10,
      saidaCentsPorMilhao: 50,
      origem: "catalogo",
    });
  });

  it("the exact id overrides the unprefixed form when both have rows", async () => {
    const { db } = fakeDatabase([
      { ...GPT_OSS_ROW, entrada: 15, saida: 60 },
      { ...GPT_OSS_ROW, id: "gpt-oss-120b", provider: "requesty", entrada: 10, saida: 50 },
    ]);
    expect(await precoDaInstalacao(db, "openai/gpt-oss-120b", "custom")).toMatchObject({
      entradaCentsPorMilhao: 15,
    });
  });
});

describe("one database trip per (provider, model) within TTL", () => {
  it("the first call queries and subsequent calls use the memo", async () => {
    const { db, consultas: queries } = fakeDatabase([GPT_OSS_ROW]);

    await custoDoModeloForaDoMotor(db, {
      model: "openai/gpt-oss-120b",
      provider: "custom",
      usage: USAGE,
    });
    await custoDoModeloForaDoMotor(db, {
      model: "openai/gpt-oss-120b",
      provider: "custom",
      usage: USAGE,
    });

    expect(queries).toHaveLength(1);
  });

  it("missing prices are memoized too: no query per turn for an unpriced model", async () => {
    const { db, consultas: queries } = fakeDatabase([]);

    await custoDoModeloForaDoMotor(db, {
      model: "provedor-x/desconhecido",
      provider: "custom",
      usage: USAGE,
    });
    await custoDoModeloForaDoMotor(db, {
      model: "provedor-x/desconhecido",
      provider: "custom",
      usage: USAGE,
    });

    expect(queries).toHaveLength(1);
  });

  it("a different provider means another key: the memo does not mix prices", async () => {
    const { db, consultas: queries } = fakeDatabase([GPT_OSS_ROW]);
    await precoDaInstalacao(db, "openai/gpt-oss-120b", "custom");
    await precoDaInstalacao(db, "openai/gpt-oss-120b", "openrouter");
    expect(queries).toHaveLength(2);
  });
});

describe("catalog prices do not change costs for models already in the static table", () => {
  it("the static-table number remains what the engine charges", () => {
    expect(precoDoModelo("claude-haiku-5-5")).toBeDefined();
    expect(costCents("claude-haiku-5-5", ONE_MILLION, "1h")).toBeCloseTo(10, 12);
  });
});
