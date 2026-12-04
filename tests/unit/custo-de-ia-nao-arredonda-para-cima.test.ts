import { beforeEach, describe, expect, it, vi } from "vitest";


const PRICES = [
  {
    model: "gpt-5.6-luna",
    prompt_cents_per_million_tokens: "20.0000",
    completion_cents_per_million_tokens: "120.0000",
    embedding_cents_per_million_tokens: null,
  },
  {

    model: "linha-sem-taxa",
    prompt_cents_per_million_tokens: null,
    completion_cents_per_million_tokens: null,
    embedding_cents_per_million_tokens: null,
  },
];



const CATALOG = [
  {
    model_id: "meta-llama/llama-3.3-70b-instruct:free",
    input_price_per_million_cents: 0,
    output_price_per_million_cents: 0,
  },
  {
    model_id: "fornecedor/modelo-sem-preco",
    input_price_per_million_cents: null,
    output_price_per_million_cents: null,
  },
];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () =>
        table === "ai_models"
          ? {
              in: (column: string, ids: string[]) => ({
                is: () => ({
                  limit: async () => ({
                    data: CATALOG.filter((l) => ids.includes(l.model_id)),
                    error: null,
                  }),
                }),
              }),
            }
          : { is: async () => ({ data: PRICES, error: null }) },
    }),
  }),
}));

import { _resetPricingCacheForTests, computeCost } from "@/lib/ai/cost";

describe("computeCost — fractional cents", () => {
  beforeEach(() => _resetPricingCacheForTests());

  it("sentiment classifier costs what it costs, not 1 cent", async () => {

    const cents = await computeCost({ model: "gpt-5.6-luna", promptTokens: 256, completionTokens: 41 });
    expect(cents).toBeCloseTo((256 * 20 + 41 * 120) / 1_000_000, 10);
    expect(cents).toBeLessThan(0.02);
  });

  it("zero tokens is zero, not a penny", async () => {
    expect(await computeCost({ model: "gpt-5.6-luna", promptTokens: 0, completionTokens: 0 })).toBe(0);
  });

  it("model that no catalog knows costs null — never a 0 that would say \"free\" for the screen and the ceiling", async () => {
    const cents = await computeCost({ model: "modelo-que-ninguem-conhece", promptTokens: 100, completionTokens: 10 });
    expect(cents).toBeNull();
  });

  it("ai_pricing line without any fee costs null, not 0", async () => {
    expect(await computeCost({ model: "linha-sem-taxa", promptTokens: 100, completionTokens: 10 })).toBeNull();
  });

  it("free catalog model (0/0) costs 0 — really free, does not display the incomplete expense warning", async () => {
    const cents = await computeCost({
      model: "meta-llama/llama-3.3-70b-instruct:free",
      promptTokens: 1000,
      completionTokens: 200,
    });
    expect(cents).toBe(0);
  });

  it("model that the catalog knows without price (null/null) costs null", async () => {
    const cents = await computeCost({ model: "fornecedor/modelo-sem-preco", promptTokens: 1000, completionTokens: 200 });
    expect(cents).toBeNull();
  });
});
