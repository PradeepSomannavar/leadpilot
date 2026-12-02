import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () =>
        Promise.resolve({
          data: [
            {
              provider: "anthropic",
              model_id: "claude-haiku-4-5",
              input_price_per_million_cents: 100,
              output_price_per_million_cents: 500,
            },
          ],
          error: null,
        }),
    }),
  }),
}));

import { computeCostCents, _resetRuntimeCostCacheForTests } from "@/lib/ai/runtime/cost";

beforeEach(() => _resetRuntimeCostCacheForTests());

describe("the cost per call is fractional", () => {
  it("the classifier call costs what it costs — not 1 cent", async () => {

    const cents = await computeCostCents({
      provider: "anthropic",
      model: "claude-haiku-4-5",
      inputTokens: 566,
      outputTokens: 47,
    });

    expect(cents).toBeCloseTo(0.0801, 3);
    expect(cents, "voltou o centavo inteiro por chamada").toBeLessThan(1);
  });

  it("small calls never become zero — 'free' remains prohibited", async () => {
    const cents = await computeCostCents({
      provider: "anthropic",
      model: "claude-haiku-4-5",
      inputTokens: 10,
      outputTokens: 1,
    });
    expect(cents).toBeGreaterThan(0);
  });

  it("a thousand small calls add up to the dollar, not a thousand cents", async () => {
    const oneCall = await computeCostCents({
      provider: "anthropic",
      model: "claude-haiku-4-5",
      inputTokens: 566,
      outputTokens: 47,
    });

    if (oneCall === null) throw new Error("claude-haiku-4-5 sem preço");
    const thousand = oneCall * 1000;

    expect(thousand).toBeLessThan(100);
  });
});
