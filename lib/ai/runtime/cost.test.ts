import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  computeCostCents,
  normalizarModeloId,
  _resetRuntimeCostCacheForTests,
} from "@/lib/ai/runtime/cost";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

interface CatalogRow {
  provider: string;
  model_id: string;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
}

function adminWithCatalog(rows: CatalogRow[]) {
  return {
    from: () => ({
      select: () => Promise.resolve({ data: rows, error: null }),
    }),
  };
}

const CATALOG = [
  {
    provider: "anthropic",
    model_id: "claude-sonnet-5",
    input_price_per_million_cents: 200,
    output_price_per_million_cents: 1000,
  },
  {
    provider: "openrouter",
    model_id: "anthropic/claude-haiku-4-5",
    input_price_per_million_cents: 100,
    output_price_per_million_cents: 500,
  },
  {


    provider: "anthropic",
    model_id: "claude-haiku-5-5",
    input_price_per_million_cents: 100,
    output_price_per_million_cents: 500,
  },
] as CatalogRow[];

beforeEach(() => {
  vi.mocked(createAdminClient).mockReset();
  _resetRuntimeCostCacheForTests();
});

describe("normalizarModeloId — ids arrive in forms unknown to the table", () => {
  it("canonical bare id passes unchanged", () => {
    expect(normalizarModeloId("claude-sonnet-5")).toEqual(["claude-sonnet-5"]);
  });

  it("a version dot becomes a hyphen, matching catalog spelling", () => {
    expect(normalizarModeloId("anthropic/claude-haiku-4.5")).toContain(
      "anthropic/claude-haiku-4-5",
    );
    expect(normalizarModeloId("claude-haiku-4.5")).toContain("claude-haiku-4-5");
  });

  it("router variant suffix is trimmed", () => {
    expect(normalizarModeloId("anthropic/claude-haiku-4.5:beta:free")).toContain(
      "anthropic/claude-haiku-4-5",
    );

    const c = normalizarModeloId("anthropic/claude-haiku-4.5:beta:free");
    expect(c.slice(1).some((x) => x.includes(":"))).toBe(false);
  });

  it("candidates go from most specific to general: exact wins", () => {


    const c = normalizarModeloId("anthropic/claude-haiku-4.5:free");
    expect(c[0]).toBe("anthropic/claude-haiku-4.5:free");
    expect(c[1]).toBe("anthropic/claude-haiku-4.5");
    expect(c).toContain("claude-haiku-4-5");
  });
});

describe("computeCostCents — three paths from issue #1931", () => {
  it("1) canonical id matches and cost is counted again", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWithCatalog(CATALOG) as never);
    const cost = await computeCostCents({
      provider: "anthropic",
      model: "claude-sonnet-5",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });

    expect(cost).toBe(1200);
  });

  it("2) dot/variant normalizes to canonical and cost is counted again", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWithCatalog(CATALOG) as never);
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "anthropic/claude-haiku-4.5:beta",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });

    expect(cost).toBe(600);
  });

  it("2b) fallback finds an id in another provider catalog sharing its price", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWithCatalog([
        {
          provider: "requesty",
          model_id: "anthropic/claude-haiku-4-5",
          input_price_per_million_cents: 100,
          output_price_per_million_cents: 500,
        },
      ]) as never,
    );
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "anthropic/claude-haiku-4-5",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost).toBe(600);
  });

  it("3) unknown cost does NOT return zero; returns null without crashing the cap", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWithCatalog(CATALOG) as never);
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "desconhecido/modelo-x:free",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });

    expect(cost).toBeNull();
    expect(cost).not.toBe(0);



    const budget = 10;
    const exceeded = cost !== null && cost > budget;
    expect(exceeded).toBe(false);
  });

  it("a catalog knowing the model without a price also returns null, not 0", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWithCatalog([
        {
          provider: "openrouter",
          model_id: "meta-llama/llama-3.3-70b-instruct",
          input_price_per_million_cents: null,
          output_price_per_million_cents: null,
        },
      ]) as never,
    );
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "meta-llama/llama-3.3-70b-instruct",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost).toBeNull();
  });

  it("4) `<m>:free` with its own row costs 0 while `<m>` keeps the paid cost", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWithCatalog([
        {
          provider: "openrouter",
          model_id: "meta-llama/llama-3.3-70b-instruct:free",
          input_price_per_million_cents: 0,
          output_price_per_million_cents: 0,
        },
        {
          provider: "openrouter",
          model_id: "meta-llama/llama-3.3-70b-instruct",
          input_price_per_million_cents: 13,
          output_price_per_million_cents: 40,
        },
      ]) as never,
    );
    const usage = { provider: "openrouter", inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(await computeCostCents({ ...usage, model: "meta-llama/llama-3.3-70b-instruct:free" })).toBe(0);
    expect(await computeCostCents({ ...usage, model: "meta-llama/llama-3.3-70b-instruct" })).toBe(53);
  });

  it("5) `:free` without its own row does NOT inherit paid pricing, even through another-provider fallback", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWithCatalog([
        {
          provider: "openrouter",
          model_id: "anthropic/claude-haiku-4-5",
          input_price_per_million_cents: 100,
          output_price_per_million_cents: 500,
        },
        {
          provider: "requesty",
          model_id: "anthropic/claude-haiku-4.5",
          input_price_per_million_cents: 100,
          output_price_per_million_cents: 500,
        },
      ]) as never,
    );
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "anthropic/claude-haiku-4.5:free",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost).toBeNull();
  });

  it("5b) `:free` with a paid row ONLY under another provider also returns null", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWithCatalog([
        {
          provider: "requesty",
          model_id: "anthropic/claude-haiku-4-5",
          input_price_per_million_cents: 100,
          output_price_per_million_cents: 500,
        },
      ]) as never,
    );
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "anthropic/claude-haiku-4.5:free",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost).toBeNull();
  });

  it("6) 0/0 is truly free: costs 0, not null", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWithCatalog([
        {
          provider: "openrouter",
          model_id: "google/gemma-3-27b-it",
          input_price_per_million_cents: 0,
          output_price_per_million_cents: 0,
        },
      ]) as never,
    );
    const cost = await computeCostCents({
      provider: "openrouter",
      model: "google/gemma-3-27b-it",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(cost).toBe(0);
  });
});

describe("computeCostCents — Claude Haiku 5.5 tier (#4123)", () => {
  const usage = { provider: "anthropic", inputTokens: 100_000, outputTokens: 10_000 };

  beforeEach(() => {
    vi.mocked(createAdminClient).mockReturnValue(adminWithCatalog(CATALOG) as never);
  });

  it("up to 100 thousand input tokens uses the usual price", async () => {
    expect(await computeCostCents({ ...usage, model: "claude-haiku-5-5" })).toBe(15);

    expect(await computeCostCents({ ...usage, model: "claude-haiku-5-5", inputTokens: 100_000 })).toBe(15);
  });

  it("100.001 input tokens: the entire call (input + output) costs 5×", async () => {
    const cost = await computeCostCents({ ...usage, model: "claude-haiku-5-5", inputTokens: 100_001 });


    expect(cost).toBeCloseTo(75.0005, 10);
    expect(cost).not.toBe(75);
  });

  it("a model other than Haiku 5.5 does not multiply above 100k", async () => {

    expect(
      await computeCostCents({ ...usage, provider: "anthropic", model: "claude-sonnet-5", inputTokens: 100_001 }),
    ).toBeCloseTo(30.0002, 10);

    expect(
      await computeCostCents({ ...usage, provider: "openrouter", model: "anthropic/claude-haiku-4-5", inputTokens: 100_001 }),
    ).toBeCloseTo(15.0001, 10);
  });

  it("all three id spellings apply the tier", async () => {
    const above = { ...usage, inputTokens: 100_001 };
    for (const model of ["claude-haiku-5-5", "claude-haiku-5.5", "anthropic/claude-haiku-5.5:beta"]) {
      expect(await computeCostCents({ ...above, model }), model).toBeCloseTo(75.0005, 10);
    }
  });
});
