import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import type { Logger } from "@/lib/agent-engine/obs/logger";
import {
  _esquecerPrecosDoCatalogoParaTestes,
  custoDoModeloForaDoMotor,
  precoDaInstalacao,
} from "@/lib/agent-engine/edge/llm/pricing-do-catalogo";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ONLY_IN_TABLE = "triagem-3034/so-na-tabela-120b";
const IN_TWO = "triagem-3034/nos-dois";

beforeAll(async () => {

  await pool.query(
    `insert into public.ai_pricing (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens)
     values ($1, 15, 60)`,
    [ONLY_IN_TABLE],
  );

  await pool.query(
    `insert into public.ai_pricing (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens)
     values ($1, 999, 999)`,
    [IN_TWO],
  );
  await pool.query(
    `insert into public.ai_models (provider, model_id, display_name, input_price_per_million_cents, output_price_per_million_cents)
     values ('openrouter', $1, 'triagem 3034', 10, 40)`,
    [IN_TWO],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("installation catalog price — SQL against actual schema", () => {
  it("line only in ai_pricing: Postgres accepts the query and the price comes out", async () => {
    _esquecerPrecosDoCatalogoParaTestes();
    const price = await precoDaInstalacao(pool, ONLY_IN_TABLE, "custom");
    expect(price).toEqual({
      entradaCentsPorMilhao: 15,
      saidaCentsPorMilhao: 60,
      origem: "tabela_de_preco",
    });
  });

  it("the case of the issue in cents: 2 input MTok + 1 output MTok = 90", async () => {
    _esquecerPrecosDoCatalogoParaTestes();
    const cost = await custoDoModeloForaDoMotor(pool, {
      model: ONLY_IN_TABLE,
      provider: "custom",
      usage: {
        inputTokens: 2_000_000,
        outputTokens: 1_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    });
    expect(cost).toBe(90);
  });

  it("line in both: ai_models beats ai_pricing", async () => {
    _esquecerPrecosDoCatalogoParaTestes();
    const price = await precoDaInstalacao(pool, IN_TWO, "custom");
    expect(price).toEqual({
      entradaCentsPorMilhao: 10,
      saidaCentsPorMilhao: 40,
      origem: "catalogo",
    });
  });

  it("id that is not in any table: null, and not due to a query error", async () => {
    _esquecerPrecosDoCatalogoParaTestes();
    const notices: string[] = [];
    const log: Logger = {
      info: () => undefined,
      warn: (msg) => notices.push(msg),
      error: (msg) => notices.push(msg),
    };
    const cost = await custoDoModeloForaDoMotor(pool, {
      model: "triagem-3034/nao-existe",
      provider: "custom",
      usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
      log,
    });
    expect(cost).toBeNull();

    expect(notices).toEqual([
      "llm: modelo sem preço no motor nem no catálogo — a chamada grava custo nulo",
    ]);
  });
});
