import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BEFORE_OF_TURN = new Date("2026-12-31T23:59:59.999Z");
const TURN_2027 = new Date("2027-01-01T00:00:00.000Z");

const FLASH = ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"] as const;

const AI_PRICING = [
  ...FLASH.map((model) => ({
    model,
    prompt_cents_per_million_tokens: 150,
    completion_cents_per_million_tokens: 750,
    embedding_cents_per_million_tokens: null,
  })),
  {
    model: "gemini-3.5-flash",
    prompt_cents_per_million_tokens: 150,
    completion_cents_per_million_tokens: 111,
    embedding_cents_per_million_tokens: null,
  },

  {
    model: "gemini-4-argon",
    prompt_cents_per_million_tokens: 400,
    completion_cents_per_million_tokens: 2000,
    embedding_cents_per_million_tokens: null,
  },
];

const AI_MODELS = FLASH.map((model_id) => ({
  model_id,
  input_price_per_million_cents: 150,
  output_price_per_million_cents: 750,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "ai_models") {
        return {
          select: () => ({
            in: (col: string, ids: string[]) => ({
              is: () => ({
                limit: async () => ({
                  data: AI_MODELS.filter((row) => ids.includes(row.model_id)),
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          is: async () => ({ data: AI_PRICING, error: null }),
        }),
      };
    },
  }),
}));

import { _resetPricingCacheForTests, computeCost } from "@/lib/ai/cost";

async function cents(
  model: string,
  tokens: { promptTokens?: number; completionTokens?: number },
  inValue?: Date,
): Promise<number | null> {
  return computeCost({ model, ...tokens, ...(inValue ? { em: inValue } : {}) });
}

describe("computeCost — Gemini 3.6/3.7/3.8 Flash respects costCents flip", () => {
  beforeEach(() => {
    _resetPricingCacheForTests();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(FLASH)(
    "%s charges 75/375 in the last month of the promo, with ai_pricing already at 150/750",
    async (model) => {
      expect(await cents(model, { promptTokens: 1_000_000 }, BEFORE_OF_TURN)).toBeCloseTo(75, 6);
      expect(await cents(model, { completionTokens: 1_000_000 }, BEFORE_OF_TURN)).toBeCloseTo(375, 6);
    },
  );

  it.each(FLASH)("%s charges 150/750 as of 2027-01-01T00:00:00.000Z", async (model) => {
    expect(await cents(model, { promptTokens: 1_000_000 }, TURN_2027)).toBeCloseTo(150, 6);
    expect(await cents(model, { completionTokens: 1_000_000 }, TURN_2027)).toBeCloseTo(750, 6);
  });

  it("the provider/ prefix and the date suffix follow the same cut", async () => {
    expect(await cents("google/gemini-3.8-flash", { promptTokens: 1_000_000 }, BEFORE_OF_TURN)).toBeCloseTo(
      75,
      6,
    );
    expect(await cents("google/gemini-3.6-flash", { completionTokens: 1_000_000 }, TURN_2027)).toBeCloseTo(
      750,
      6,
    );
    expect(
      await cents("google/gemini-3.8-flash-20270101", { promptTokens: 1_000_000 }, BEFORE_OF_TURN),
    ).toBeCloseTo(75, 6);
    expect(await cents("gemini-3.7-flash-20261231", { completionTokens: 1_000_000 }, TURN_2027)).toBeCloseTo(
      750,
      6,
    );
  });

  it("without an instant, the clock now is the same cut (workers' path)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_OF_TURN);
    expect(await cents("gemini-3.8-flash", { promptTokens: 1_000_000 })).toBeCloseTo(75, 6);
    vi.setSystemTime(TURN_2027);
    _resetPricingCacheForTests();
    expect(await cents("google/gemini-3.7-flash", { completionTokens: 1_000_000 })).toBeCloseTo(750, 6);
  });

  it("gemini-4-argon charges 200/1000 until 2026-12-01T00:00:00Z, with ai_pricing already at 400/2000", async () => {
    const before = new Date("2026-11-30T23:59:59.999Z");
    const turn = new Date("2026-12-01T00:00:00.000Z");
    expect(await cents("gemini-4-argon", { promptTokens: 1_000_000 }, before)).toBeCloseTo(200, 6);
    expect(await cents("google/gemini-4-argon", { completionTokens: 1_000_000 }, before)).toBeCloseTo(1000, 6);
    expect(await cents("gemini-4-argon", { promptTokens: 1_000_000 }, turn)).toBeCloseTo(400, 6);
    expect(await cents("gemini-4-argon", { completionTokens: 1_000_000 }, turn)).toBeCloseTo(2000, 6);
  });

  it("a model without this twist remains in the ai_pricing line", async () => {
    expect(await cents("gemini-3.5-flash", { promptTokens: 1_000_000 }, BEFORE_OF_TURN)).toBeCloseTo(150, 6);
    expect(await cents("gemini-3.5-flash", { completionTokens: 1_000_000 }, TURN_2027)).toBeCloseTo(111, 6);
  });
});
