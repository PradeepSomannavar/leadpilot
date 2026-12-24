import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect } from "vitest";

import { costCents, modelPrice, type TokenUsage } from "./pricing";

const NOTHING: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

const BEFORE_CUTOFF = new Date("2026-12-31T23:59:59.999Z");
const CUTOFF_2027 = new Date("2027-01-01T00:00:00.000Z");


function input(model: string, inValue?: Date): number | null {
  return costCents(model, { ...NOTHING, inputTokens: 1_000_000 }, "1h", inValue);
}


function output(model: string, inValue?: Date): number | null {
  return costCents(model, { ...NOTHING, outputTokens: 1_000_000 }, "1h", inValue);
}


function cacheRead(model: string, inValue?: Date): number | null {
  return costCents(model, { ...NOTHING, inputTokens: 1_000_000, cacheReadTokens: 1_000_000 }, "1h", inValue);
}


function cacheWrite(model: string, ttl: "5m" | "1h", inValue?: Date): number | null {
  return costCents(model, { ...NOTHING, inputTokens: 1_000_000, cacheWriteTokens: 1_000_000 }, ttl, inValue);
}

describe("costCents — each rate separately, per model", () => {


  it.each([


    ["claude-haiku-5-5", 10, 50, 1, 12.5, 20],
    ["claude-sonnet-5-5", 200, 1000, 10, 250, 400],
    ["claude-opus-5-5", 400, 2000, 20, 500, 800],
    ["claude-sonnet-5", 200, 1000, 20, 250, 400],
    ["claude-sonnet-4-6", 300, 1500, 30, 375, 600],
    ["claude-haiku-4-5", 100, 500, 10, 125, 200],
    ["claude-opus-5", 500, 2500, 50, 625, 1000],
    ["claude-opus-4-8", 500, 2500, 50, 625, 1000],
    ["claude-opus-4-7", 500, 2500, 50, 625, 1000],
    ["claude-opus-4-6", 500, 2500, 50, 625, 1000],
    ["claude-opus-4-5", 500, 2500, 50, 625, 1000],

    ["claude-opus-4-1", 1500, 7500, 150, 1875, 3000],
    ["claude-opus-4", 1500, 7500, 150, 1875, 3000],

    ["gpt-4o-mini", 15, 60, 7.5, 15, 15],
    ["gpt-4o", 250, 1000, 125, 250, 250],
    ["gpt-4o-2024-05-13", 500, 1500, 500, 500, 500],


    ["gpt-6-astra", 1000, 5000, 100, 1250, 1250],
    ["gpt-6.1-sol", 200, 1000, 10, 250, 250],

    ["gpt-6.1-terra", 200, 500, 10, 250, 250],
    ["gpt-6-luna", 10, 50, 1, 12.5, 12.5],
    ["gpt-5.6-terra", 200, 1200, 20, 250, 250],
    ["gpt-5.6-sol", 400, 2000, 40, 500, 500],
    ["gpt-5.6-luna", 20, 120, 2, 25, 25],
    ["gpt-5.5", 500, 3000, 50, 500, 500],
    ["gpt-5.5-pro", 3000, 18000, 3000, 3000, 3000],
    ["gpt-5.4", 250, 1500, 25, 250, 250],
    ["gpt-5.4-mini", 75, 450, 7.5, 75, 75],
    ["gpt-5.4-nano", 20, 125, 2, 20, 20],
    ["gpt-5.4-pro", 3000, 18000, 3000, 3000, 3000],


    ["gemini-3.1-flash-lite", 25, 150, 2.5, 25, 25],
    ["gemini-3.5-flash", 150, 900, 15, 150, 150],
    ["gemini-3.5-flash-lite", 30, 250, 3, 30, 30],
    ["gemini-3.1-pro-preview", 200, 1200, 20, 200, 200],
    ["gemini-2.5-pro", 125, 1000, 12.5, 125, 125],
    ["gemini-2.5-flash", 30, 250, 3, 30, 30],
    ["gemini-2.5-flash-lite", 10, 40, 1, 10, 10],
    ["gemini-2.0-flash", 10, 40, 10, 10, 10],
  ])("%s", (model, cIn, cOut, cRead, cWrite5m, cWrite1h) => {
    expect(input(model)).toBeCloseTo(cIn, 6);
    expect(output(model)).toBeCloseTo(cOut, 6);
    expect(cacheRead(model)).toBeCloseTo(cRead, 6);
    expect(cacheWrite(model, "5m")).toBeCloseTo(cWrite5m, 6);
    expect(cacheWrite(model, "1h")).toBeCloseTo(cWrite1h, 6);
  });
});

describe("Gemini 3.6/3.7/3.8 Flash — promotion ends at 2027-01-01T00:00:00Z", () => {
  const MODELS = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"] as const;

  it.each(MODELS)("%s charges the promotional rate just before the cutoff", (model) => {
    expect(input(model, BEFORE_CUTOFF)).toBeCloseTo(75, 6);
    expect(output(model, BEFORE_CUTOFF)).toBeCloseTo(375, 6);
    expect(cacheRead(model, BEFORE_CUTOFF)).toBeCloseTo(7.5, 6);
    expect(cacheWrite(model, "5m", BEFORE_CUTOFF)).toBeCloseTo(75, 6);
    expect(cacheWrite(model, "1h", BEFORE_CUTOFF)).toBeCloseTo(75, 6);
  });

  it.each(MODELS)("%s charges 1.50/7.50/0.15 starting at 2027-01-01T00:00:00Z", (model) => {
    expect(input(model, CUTOFF_2027)).toBeCloseTo(150, 6);
    expect(output(model, CUTOFF_2027)).toBeCloseTo(750, 6);
    expect(cacheRead(model, CUTOFF_2027)).toBeCloseTo(15, 6);
    expect(cacheWrite(model, "5m", CUTOFF_2027)).toBeCloseTo(150, 6);
    expect(cacheWrite(model, "1h", CUTOFF_2027)).toBeCloseTo(150, 6);
  });

  it("the OpenRouter google/ prefix follows the cutoff", () => {
    expect(input("google/gemini-3.8-flash", BEFORE_CUTOFF)).toBeCloseTo(75, 6);
    expect(input("google/gemini-3.8-flash", CUTOFF_2027)).toBeCloseTo(150, 6);
    expect(output("google/gemini-3.6-flash", CUTOFF_2027)).toBeCloseTo(750, 6);
    expect(cacheRead("google/gemini-3.7-flash", CUTOFF_2027)).toBeCloseTo(15, 6);
    expect(input("google/gemini-3.8-flash-20270101", CUTOFF_2027)).toBeCloseTo(150, 6);
    expect(input("gemini-3.6-flash-20261231", BEFORE_CUTOFF)).toBeCloseTo(75, 6);
  });

  it("a Gemini without a promotion does not change price at the cutoff", () => {
    expect(input("gemini-3.5-flash", BEFORE_CUTOFF)).toBeCloseTo(150, 6);
    expect(input("gemini-3.5-flash", CUTOFF_2027)).toBeCloseTo(150, 6);
    expect(input("gemini-3.1-flash-lite", CUTOFF_2027)).toBeCloseTo(25, 6);
  });
});

describe("Gemini 4 Argon — promotion ends at 2026-12-01T00:00:00Z", () => {
  const BEFORE_ARGON_CUTOFF = new Date("2026-11-30T23:59:59.999Z");
  const ARGON_CUTOFF = new Date("2026-12-01T00:00:00.000Z");

  it("charges the promotional rate just before the cutoff", () => {
    expect(input("gemini-4-argon", BEFORE_ARGON_CUTOFF)).toBeCloseTo(200, 6);
    expect(output("gemini-4-argon", BEFORE_ARGON_CUTOFF)).toBeCloseTo(1000, 6);
    expect(cacheRead("gemini-4-argon", BEFORE_ARGON_CUTOFF)).toBeCloseTo(10, 6);
    expect(cacheWrite("gemini-4-argon", "5m", BEFORE_ARGON_CUTOFF)).toBeCloseTo(200, 6);
    expect(cacheWrite("gemini-4-argon", "1h", BEFORE_ARGON_CUTOFF)).toBeCloseTo(200, 6);
  });

  it("charges 4/20/0.20 starting at 2026-12-01T00:00:00Z", () => {
    expect(input("gemini-4-argon", ARGON_CUTOFF)).toBeCloseTo(400, 6);
    expect(output("gemini-4-argon", ARGON_CUTOFF)).toBeCloseTo(2000, 6);
    expect(cacheRead("gemini-4-argon", ARGON_CUTOFF)).toBeCloseTo(20, 6);
    expect(cacheWrite("gemini-4-argon", "5m", ARGON_CUTOFF)).toBeCloseTo(400, 6);
    expect(cacheWrite("gemini-4-argon", "1h", ARGON_CUTOFF)).toBeCloseTo(400, 6);
  });

  it("the google/ prefix and date suffix follow the cutoff", () => {
    expect(input("google/gemini-4-argon", BEFORE_ARGON_CUTOFF)).toBeCloseTo(200, 6);
    expect(output("google/gemini-4-argon", ARGON_CUTOFF)).toBeCloseTo(2000, 6);
    expect(input("gemini-4-argon-20261201", ARGON_CUTOFF)).toBeCloseTo(400, 6);
  });

  it("each promotion has its own cutoff: Argon does not affect Flash", () => {
    expect(input("gemini-3.8-flash", ARGON_CUTOFF)).toBeCloseTo(75, 6);
    expect(input("gemini-4-argon", BEFORE_CUTOFF)).toBeCloseTo(400, 6);
  });

  it("an id merely sharing a prefix does not inherit Argon pricing", () => {
    expect(modelPrice("gemini-4")).toBeUndefined();
    expect(modelPrice("gemini-4-argon-pro")).toBeUndefined();
  });
});

describe("costCents — cache TTL follows the LLM_CACHE_TTL knob", () => {
  it("a 5m write costs 1.25× input, not 2×", () => {
    expect(cacheWrite("claude-sonnet-5", "5m")).toBeCloseTo(250, 6);
    expect(cacheWrite("claude-sonnet-5", "1h")).toBeCloseTo(400, 6);
  });

  it("without a TTL, repository doctrine applies: 1h", () => {
    const withWrite: TokenUsage = { ...NOTHING, inputTokens: 1_000_000, cacheWriteTokens: 1_000_000 };
    expect(costCents("claude-sonnet-5", withWrite)).toBeCloseTo(400, 6);
  });
});

describe("costCents — an id unknown to the table returns NULL", () => {
  it.each([
    ["gpt-desconhecido-9"],
    ["claude-inexistente-9"],
    [""],


    ["claude-sonnet-50"],
    ["claude-opus-4-9"],
    ["claude-opus-48"],


    ["claude-haiku-5"],
    ["claude-haiku-5-50"],
    ["claude-haiku-5-5-1"],
    ["claude-haiku-55"],


    ["gpt-6-sol"],
    ["gpt-6"],
    ["gpt-6.1-luna"],
    ["gpt-6-luna-mini"],


    ["anthropic/claude-sonnet-50"],
    ["anthropic/claude-opus-4-9"],
    ["anthropic.claude-sonnet-5"],
  ])("%s → null", (model) => {
    expect(costCents(model, { ...NOTHING, inputTokens: 1_000_000 })).toBeNull();
    expect(modelPrice(model)).toBeUndefined();
  });
});

describe("costCents — id with provider/ prefix (OpenRouter format)", () => {
  it.each([

    ["anthropic/claude-sonnet-5", 200, 1000, 20, 250, 400],
    ["anthropic/claude-sonnet-4-6", 300, 1500, 30, 375, 600],
    ["anthropic/claude-haiku-4-5", 100, 500, 10, 125, 200],
    ["anthropic/claude-opus-5", 500, 2500, 50, 625, 1000],
    ["anthropic/claude-haiku-5-5", 10, 50, 1, 12.5, 20],
    ["openai/gpt-6-luna", 10, 50, 1, 12.5, 12.5],
    ["google/gemini-3.5-flash-lite", 30, 250, 3, 30, 30],
  ])("%s costs the same as the unprefixed id", (model, cIn, cOut, cRead, cWrite5m, cWrite1h) => {
    expect(input(model)).toBeCloseTo(cIn, 6);
    expect(output(model)).toBeCloseTo(cOut, 6);
    expect(cacheRead(model)).toBeCloseTo(cRead, 6);
    expect(cacheWrite(model, "5m")).toBeCloseTo(cWrite5m, 6);
    expect(cacheWrite(model, "1h")).toBeCloseTo(cWrite1h, 6);
  });

  it("vendor date suffixes are tolerated even with the provider/ prefix", () => {
    expect(input("anthropic/claude-opus-4-1-20250805")).toBeCloseTo(1500, 6);
    expect(input("anthropic/claude-sonnet-4-5-20250929")).toBeCloseTo(300, 6);
  });

  it("cache TTL still follows the knob with a prefix", () => {
    expect(cacheWrite("anthropic/claude-sonnet-5", "5m")).toBeCloseTo(250, 6);
    expect(cacheWrite("anthropic/claude-sonnet-5", "1h")).toBeCloseTo(400, 6);
  });

  it("the real conversation with a prefix stops being null", () => {
    const realTurn: TokenUsage = {
      inputTokens: 359_369,
      outputTokens: 4_070,
      cacheReadTokens: 294_128,
      cacheWriteTokens: 0,
    };
    const cost = costCents("anthropic/claude-sonnet-5", realTurn);
    expect(cost).not.toBeNull();
    expect(cost).toBeGreaterThan(22);
    expect(cost).toBeLessThan(24);
  });
});

describe("costCents — id with DOT instead of hyphen (current OpenRouter format)", () => {
  const USAGE: TokenUsage = {
    inputTokens: 359_369,
    outputTokens: 4_070,
    cacheReadTokens: 294_128,
    cacheWriteTokens: 0,
  };

  it("the dotted id costs the SAME as the canonical hyphenated id", () => {
    const canonical = costCents("claude-haiku-5-5", USAGE, "1h");
    const withDot = costCents("anthropic/claude-haiku-5.5", USAGE, "1h");
    expect(canonical).not.toBeNull();
    expect(withDot).not.toBeNull();
    expect(withDot).toBeCloseTo(canonical as number, 10);
  });

  it.each([

    ["anthropic/claude-haiku-5.5", "claude-haiku-5-5"],
    ["anthropic/claude-haiku-4.5", "claude-haiku-4-5"],
    ["anthropic/claude-sonnet-5.5", "claude-sonnet-5-5"],
    ["anthropic/claude-opus-5.5", "claude-opus-5-5"],
  ])("%s prices like %s across all rates", (withDot, canonical) => {
    expect(input(withDot)).toBeCloseTo(input(canonical) as number, 6);
    expect(output(withDot)).toBeCloseTo(output(canonical) as number, 6);
    expect(cacheRead(withDot)).toBeCloseTo(cacheRead(canonical) as number, 6);
    expect(cacheWrite(withDot, "1h")).toBeCloseTo(
      cacheWrite(canonical, "1h") as number,
      6,
    );
  });

  it("dot + vendor date suffix matches the undated row", () => {
    expect(input("anthropic/claude-haiku-4.5-20251001")).toBeCloseTo(100, 6);
  });
});

describe("costCents — vendor date suffixes are tolerated", () => {
  it.each([
    ["claude-opus-4-1-20250805", 1500],
    ["claude-opus-4-20250514", 1500],
    ["claude-sonnet-4-5-20250929", 300],
    ["claude-haiku-4-5-20251001", 100],
    ["gpt-4o-mini-2024-07-18", 15],
    ["gpt-4o-2024-08-06", 250],
  ])("%s costs the same as the undated id", (model, cIn) => {
    expect(input(model)).toBeCloseTo(cIn, 6);
  });

  it("a separately priced snapshot does not inherit the undated id price (gpt-4o-2024-05-13)", () => {
    expect(input("gpt-4o-2024-05-13")).toBeCloseTo(500, 6);
    expect(input("gpt-4o-2024-05-13")).not.toBeCloseTo(250, 6);
  });

  it("a malformed date does not become a silent discount", () => {
    expect(input("claude-opus-4-1-2025")).toBeNull();
    expect(input("claude-opus-4-1-202508051")).toBeNull();
  });
});

describe("costCents — the real conversation behind this PR", () => {
  it("359,369 input with 294,128 from cache, on claude-sonnet-5", () => {
    const realTurn: TokenUsage = {
      inputTokens: 359_369,
      outputTokens: 4_070,
      cacheReadTokens: 294_128,
      cacheWriteTokens: 0,
    };

    const expected = (((359_369 - 294_128) * 2 + 294_128 * 0.2 + 4_070 * 10) / 1_000_000) * 100;
    expect(costCents("claude-sonnet-5", realTurn)).toBeCloseTo(expected, 6);


    expect(costCents("claude-sonnet-5", realTurn)).toBeGreaterThan(22);
    expect(costCents("claude-sonnet-5", realTurn)).toBeLessThan(24);
  });

  it("gpt-4o-mini with real tokens does not return null cost (Anditec / issue #1478)", () => {
    const realTurn: TokenUsage = {
      inputTokens: 1_200,
      outputTokens: 150,
      cacheReadTokens: 500,
      cacheWriteTokens: 0,
    };
    const cost = costCents("gpt-4o-mini", realTurn);
    expect(cost).not.toBeNull();
    expect(cost).toBeCloseTo(0.02325, 5);
  });
});

describe("costCents — Jev charges input only, in fractions of a cent", () => {
  it("1 MTok input costs 4.2 cents and output is free", () => {
    expect(input("jev-1.13.0")).toBeCloseTo(4.2, 10);
    expect(output("jev-1.13.0")).toBe(0);
  });

  it("a real measurement (388 input, 18 output) is a fraction, never 1 cent", () => {


    const cost = costCents("jev-1.13.0", { ...NOTHING, inputTokens: 388, outputTokens: 18 });
    expect(cost).toBeCloseTo(0.0016296, 7);
  });

  it("the moving alias does NOT inherit the pinned version price", () => {
    expect(costCents("jev-latest", { ...NOTHING, inputTokens: 1_000 })).toBeNull();
  });
});

describe("catalog — Gemini 3.6/3.7/3.8 Flash remains at 150/750 in both tables", () => {


  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

  function lastBillingPrice(id: string): { prompt: number; completion: number; notes: string } | undefined {
    const re = new RegExp(`\\('${id}',\\s*(\\d+)(?:\\.\\d+)?,\\s*(\\d+)(?:\\.\\d+)?,\\s*(?:NULL|\\d+(?:\\.\\d+)?),\\s*[^,]+,\\s*(?:NULL|'[^']*'),\\s*'([^']*)'`, "g");
    let lastValue: { prompt: number; completion: number; notes: string } | undefined;
    for (const m of baseline.matchAll(re)) {
      lastValue = { prompt: Number(m[1]), completion: Number(m[2]), notes: m[3]! };
    }
    return lastValue;
  }

  function lastScreenPrice(id: string): { entrada: number; saida: number } | undefined {
    const re = new RegExp(`'${id}',\\s*'[^']*',\\s*'[^']*',\\s*(?:NULL|\\d+),\\s*(\\d+),\\s*(\\d+),\\s*true,`, "g");
    let lastValue: { entrada: number; saida: number } | undefined;
    for (const m of baseline.matchAll(re)) {
      lastValue = { entrada: Number(m[1]), saida: Number(m[2]) };
    }
    return lastValue;
  }

  it.each(["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"])(
    "%s is 150/750 in catalog and billing, with catalog notes",
    (id) => {
      const screen = lastScreenPrice(id);
      const bill = lastBillingPrice(id);
      expect(screen, `${id} sem preço em ai_models`).toEqual({ entrada: 150, saida: 750 });
      expect(bill?.prompt, `${id} entrada em ai_pricing`).toBe(150);
      expect(bill?.completion, `${id} saída em ai_pricing`).toBe(750);
      expect(bill?.notes.startsWith("catálogo"), `${id} notes=${bill?.notes}`).toBe(true);
      expect(screen?.entrada).toBe(bill?.prompt);
      expect(screen?.saida).toBe(bill?.completion);
    },
  );

  it("gemini-4-argon is 400/2000 (rate from 01/12/2026) in catalog and billing", () => {
    const screen = lastScreenPrice("gemini-4-argon");
    const bill = lastBillingPrice("gemini-4-argon");
    expect(screen, "gemini-4-argon sem preço em ai_models").toEqual({ entrada: 400, saida: 2000 });
    expect(bill?.prompt).toBe(400);
    expect(bill?.completion).toBe(2000);
    expect(bill?.notes.startsWith("catálogo"), `notes=${bill?.notes}`).toBe(true);
  });
});
