import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");


function blockOfBackfillOfPrices(): string {
  const start = BASELINE.indexOf(
    "insert into public.ai_pricing (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, notes)",
  );
  expect(start, "bloco do backfill 0068 não encontrado no baseline.sql").toBeGreaterThan(-1);
  const end = BASELINE.indexOf(";", start);
  expect(end, "bloco do backfill sem fechamento ';'").toBeGreaterThan(start);
  return BASELINE.slice(start, end);
}

describe("backfill 0068 deduplicates by model_id", () => {
  const block = blockOfBackfillOfPrices();

  it("the block exists and is the string 'backfill 0068 from ai_models'", () => {
    expect(block).toContain("'backfill 0068 a partir de ai_models'");
  });

  it("select uses `distinct on (m.model_id)` for ONE row per model_id", () => {
    expect(
      block,
      "ai_models é único por (provider, model_id): SEM distinct on (m.model_id), o MESMO " +
        "model_id sob dois provedores gera DUAS linhas no mesmo INSERT e a PK ai_pricing_pkey " +
        "(só model) recusa — o update.sh para na etapa do banco (issue #1998).",
    ).toMatch(/select distinct on \(m\.model_id\)/);
  });

  it("order by deterministically chooses the provider with the lowest price in the tie", () => {
    expect(
      block,
      "o `order by` precisa ter model_id primeiro (domínio do distinct on) e " +
        "input_price em segundo, para escolher o provedor mais barato em caso de empate " +
        "de forma determinística.",
    ).toMatch(/order by m\.model_id,\s*m\.input_price_per_million_cents asc\b/);
  });

  it("the idempotency of `not exists` is preserved", () => {
    expect(block).toContain("not exists");
    expect(block).toContain("p.model = m.model_id and p.superseded_at is null");
  });

  it("there is only ONE of these blocks in the baseline (dump + appendix), and it is the only model price INSERT", () => {
    const incidents = BASELINE.split(
      "insert into public.ai_pricing (model, prompt_cents_per_million_tokens, completion_cents_per_million_tokens, notes)",
    ).length;
    expect(incidents).toBe(2);
  });
});