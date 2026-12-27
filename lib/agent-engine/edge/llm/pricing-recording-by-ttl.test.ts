import { describe, expect, it } from "vitest";

import { costCents, oneHourCacheWriteTokens } from "./pricing";
import { rawStepUsages } from "./run-model-call";

const SONNET_5 = "claude-sonnet-5";

describe("costCents with cache-write splitting by TTL", () => {
  it("each portion at its rate: 800 thousand at 5 min and 200 thousand at 1 h", () => {
    const c = costCents(SONNET_5, {
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 1_000_000,
      cacheWrite1hTokens: 200_000,
    });
    // 0,8 × US$ 2,50 + 0,2 × US$ 4,00 = US$ 2,80
    expect(c).toBeCloseTo(280, 6);
  });

  it("without the split, prefix TTL applies to the entire write (previous behavior)", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1_000_000 };
    expect(costCents(SONNET_5, usage, "1h")).toBeCloseTo(400, 6);
    expect(costCents(SONNET_5, usage, "5m")).toBeCloseTo(250, 6);
  });

  it("the split overrides TTL: with it the knob does not change cost", () => {
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 1_000_000,
      cacheWrite1hTokens: 1_000_000,
    };
    expect(costCents(SONNET_5, usage, "5m")).toBeCloseTo(400, 6);
  });

  it("a 1 h portion larger than the write does not overcharge", () => {
    expect(
      costCents(SONNET_5, {
        inputTokens: 100,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 100,
        cacheWrite1hTokens: 999,
      }),
    ).toBeCloseTo((100 * 4) / 1_000_000 * 100, 9);
  });

  it("⭐ measured month: with invoice splitting, CRM cost matches the invoice (US$ 50.20)", () => {


    const recorded = 7_626_010;
    const oneHour = oneHourCacheWriteTokens(
      [{ cache_creation: { ephemeral_5m_input_tokens: 6_164_000, ephemeral_1h_input_tokens: 1_492_500 } }],
      recorded,
    );
    const usage = {
      inputTokens: 81_278_386,
      outputTokens: 1_402_815,
      cacheReadTokens: 73_643_185,
      cacheWriteTokens: recorded,
    };
    const before = costCents(SONNET_5, usage)! / 100;
    const after = costCents(SONNET_5, { ...usage, cacheWrite1hTokens: oneHour })! / 100;
    expect(before).toBeCloseTo(59.28, 1);
    expect(after).toBeCloseTo(50.2, 0);
    expect(Math.abs(after - 50.2) / 50.2).toBeLessThan(0.005);
  });
});

describe("gravacaoDeUmaHora — split read from each step raw usage", () => {
  it("sums the steps and returns the proportional share of total writes", () => {
    const steps = [
      { cache_creation: { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 100 } },
      { cache_creation: { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 100 } },
    ];
    expect(oneHourCacheWriteTokens(steps, 1000)).toBe(200);

    expect(oneHourCacheWriteTokens(steps, 500)).toBe(100);
  });

  it("without a split in any step (another provider): undefined, cost falls back to TTL", () => {
    expect(oneHourCacheWriteTokens([{ input_tokens: 10 }, undefined, null], 1000)).toBeUndefined();
    expect(oneHourCacheWriteTokens([], 1000)).toBeUndefined();
  });

  it("a present zero split (nothing written): zero", () => {
    expect(oneHourCacheWriteTokens([{ cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } }], 0)).toBe(0);
  });
});

describe("usosCrusDosPassos — where the engine reads the split", () => {
  it("raw usage of each tool-loop step", () => {
    const a = { cache_creation: { ephemeral_5m_input_tokens: 1 } };
    const b = { cache_creation: { ephemeral_1h_input_tokens: 2 } };
    expect(rawStepUsages({ usage: {}, steps: [{ usage: { raw: a } }, { usage: { raw: b } }] })).toEqual([a, b]);
  });

  it("without steps, result usage", () => {
    const raw = { cache_creation: { ephemeral_5m_input_tokens: 3 } };
    expect(rawStepUsages({ usage: { raw: raw }, steps: [] })).toEqual([raw]);
  });
});
