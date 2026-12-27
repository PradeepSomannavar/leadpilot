import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import { computeCost, _resetPricingCacheForTests } from "@/lib/ai/cost";
import { computeCostCents, _resetRuntimeCostCacheForTests } from "@/lib/ai/runtime/cost";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

interface CatalogRow {
  model_id: string;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
}

interface FakeQuery {
  select: (...args: unknown[]) => FakeQuery;
  is: (...args: unknown[]) => FakeQuery;
  in: (...args: unknown[]) => FakeQuery;
  limit: (...args: unknown[]) => FakeQuery;
  then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => unknown;
}

function fakeAdmin(tables: Record<string, unknown[]>) {
  return {
    from: (table: string): FakeQuery => {
      const rows = tables[table] ?? [];
      const query = {} as FakeQuery;
      const chain = () => query;
      query.select = chain;
      query.is = chain;
      query.in = chain;
      query.limit = chain;
      query.then = (resolve) => Promise.resolve({ data: rows, error: null as null }).then(resolve);
      return query;
    },
  };
}


const CATALOG: Record<string, unknown[]> = {
  ai_pricing: [],
  ai_models: [
    {
      model_id: "claude-haiku-5-5",
      input_price_per_million_cents: 100,
      output_price_per_million_cents: 500,
    },
    {
      model_id: "claude-sonnet-5",
      input_price_per_million_cents: 200,
      output_price_per_million_cents: 1000,
    },
  ] satisfies CatalogRow[],
};

beforeEach(() => {
  vi.mocked(createAdminClient).mockReset();
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin(CATALOG) as never);
  _resetPricingCacheForTests();
  _resetRuntimeCostCacheForTests();
});

describe("computeCost — Claude Haiku 5.5 tier (#4123)", () => {
  it("up to 100 thousand input tokens charges the usual price", async () => {
    const cents = await computeCost({
      model: "claude-haiku-5-5",
      promptTokens: 100_000,
      completionTokens: 10_000,
    });
    expect(cents).toBe(15); // 10 de entrada + 5 de saída
  });

  it("100.001 input tokens multiply the entire call by 5", async () => {
    const cents = await computeCost({
      model: "claude-haiku-5-5",
      promptTokens: 100_001,
      completionTokens: 10_000,
    });
    expect(cents).toBeCloseTo(75.0005, 10);

    expect(cents).not.toBe(75);
  });

  it("the tier applies to all three id spellings", async () => {
    for (const model of ["claude-haiku-5-5", "claude-haiku-5.5", "anthropic/claude-haiku-5.5:beta"]) {
      expect(
        await computeCost({ model, promptTokens: 100_001, completionTokens: 10_000 }),
        model,
      ).toBeCloseTo(75.0005, 10);
    }
  });

  it("a model outside the family (Sonnet 5) above 100k is not multiplied", async () => {
    const cents = await computeCost({
      model: "claude-sonnet-5",
      promptTokens: 100_001,
      completionTokens: 10_000,
    });
    expect(cents).toBeCloseTo(30.0002, 10);
  });

  it("both cost paths return the SAME number for the same usage", async () => {
    for (const promptTokens of [1_000, 100_000, 100_001, 250_000]) {
      const legacy = await computeCost({
        model: "claude-haiku-5-5",
        promptTokens,
        completionTokens: 2_000,
      });
      const runtime = await computeCostCents({
        provider: "anthropic",
        model: "claude-haiku-5-5",
        inputTokens: promptTokens,
        outputTokens: 2_000,
      });
      expect(legacy, `promptTokens=${promptTokens}`).toBeCloseTo(runtime as number, 10);
    }
  });

  it("the ai_pricing row also applies the tier", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        ai_pricing: [
          {
            model: "claude-haiku-5-5",
            prompt_cents_per_million_tokens: 100,
            completion_cents_per_million_tokens: 500,
            embedding_cents_per_million_tokens: null,
          },
        ],
        ai_models: [],
      }) as never,
    );
    _resetPricingCacheForTests();
    expect(
      await computeCost({ model: "claude-haiku-5-5", promptTokens: 100_000, completionTokens: 10_000 }),
    ).toBe(15);
    _resetPricingCacheForTests();
    expect(
      await computeCost({ model: "claude-haiku-5-5", promptTokens: 100_001, completionTokens: 10_000 }),
    ).toBeCloseTo(75.0005, 10);
  });
});
