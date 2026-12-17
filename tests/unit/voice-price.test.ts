import { describe, expect, it } from "vitest";

import { voiceCostCents } from "@/lib/agent-engine/edge/llm/pricing";

describe("voiceCostCents", () => {
  it("zero characters costs zero", () => {
    expect(voiceCostCents(0)).toBe(0);
  });

  it("grows linearly with the number of characters", () => {
    const c100 = voiceCostCents(100);
    const c200 = voiceCostCents(200);
    expect(c200).toBeCloseTo(c100 * 2, 10);
  });

  it("is never negative, even with negative input (caller defect, not price defect)", () => {
    expect(voiceCostCents(-50)).toBe(0);
  });

  it("is a small fraction of a cent per character — plausible order of magnitude", () => {

    const centsTo600Chars = voiceCostCents(600);
    expect(centsTo600Chars).toBeGreaterThan(0);
    expect(centsTo600Chars).toBeLessThan(50);
  });
});
