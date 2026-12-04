import { describe, expect, it } from "vitest";

import { custoInformadoPeloOpenRouter } from "./pricing";

const step = (usage: Record<string, unknown>) => ({ response: { body: { usage } } });
const withUpstream = (cost: unknown, upstream: unknown, isByok?: boolean) => ({
  cost,
  cost_details: { upstream_inference_cost: upstream },
  ...(isByok === undefined ? {} : { is_byok: isByok }),
});

describe("custoInformadoPeloOpenRouter", () => {
  it("⭐ sums the cost of each loop step", () => {
    expect(
      custoInformadoPeloOpenRouter({ steps: [step({ cost: 0.0123 }), step({ cost: 0.0007 })] }),
    ).toBeCloseTo(1.3, 9);
  });

  it("is_byok true: OpenRouter fee plus the own-key bill", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.0005, 0.01, true))] })).toBeCloseTo(1.05, 9);
  });

  it("is_byok false: cost only; upstream is already included and adding would double it", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.95, 19, false))] })).toBeCloseTo(95, 9);
  });

  it("without is_byok, max: the documentation example (0.95 fee on 19) records 19, not 0.95", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.95, 19))] })).toBeCloseTo(1900, 9);
  });

  it("without is_byok, BYOK within allowance (zero fee): records real spending, not 0", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0, 0.5))] })).toBeCloseTo(50, 9);
  });

  it("null upstream counts as zero", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.0123, null))] })).toBeCloseTo(1.23, 9);
  });

  it("absent, NaN or textual cost: undefined — the seam falls back to the table", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step({ prompt_tokens: 10 })] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [step({ cost: Number.NaN })] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [step({ cost: "0.1" })] })).toBeUndefined();

    expect(custoInformadoPeloOpenRouter({ steps: [step({ cost: 0.01 }), step({})] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [{ response: {} }] })).toBeUndefined();
  });

  it("negative cost is rejected (table fallback); without BYOK negative upstream counts as 0", () => {

    expect(custoInformadoPeloOpenRouter({ steps: [step({ cost: -0.5 })] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [step({ cost: 0.01 }), step({ cost: -0.01 })] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.01, -5))] })).toBeCloseTo(1, 9);
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.01, -5, false))] })).toBeCloseTo(1, 9);
  });

  it("BYOK without readable upstream falls back to the table: cost alone is just the fee (0 within allowance)", () => {
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0, null, true))] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0.01, -5, true))] })).toBeUndefined();
    expect(custoInformadoPeloOpenRouter({ steps: [step({ cost: 0, is_byok: true })] })).toBeUndefined();

    expect(
      custoInformadoPeloOpenRouter({ steps: [step({ cost: 0.01 }), step(withUpstream(0, undefined, true))] }),
    ).toBeUndefined();

    expect(custoInformadoPeloOpenRouter({ steps: [step(withUpstream(0, 0, true))] })).toBe(0);
  });

  it("without steps, reads the result body; JSON text bodies are also read", () => {
    expect(custoInformadoPeloOpenRouter({ response: { body: { usage: { cost: 0.02 } } } })).toBeCloseTo(2, 9);
    expect(
      custoInformadoPeloOpenRouter({ steps: [{ response: { body: JSON.stringify({ usage: { cost: 0.03 } }) } }] }),
    ).toBeCloseTo(3, 9);
    expect(custoInformadoPeloOpenRouter({ steps: [{ response: { body: "não é json" } }] })).toBeUndefined();
  });
});
