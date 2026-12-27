import { describe, expect, it } from "vitest";

import { resolveBand, SCORE_BAND_LABELS, type ScoreBand } from "@/lib/kanban/score-band";

describe("score range with hysteresis", () => {
  it("first reading uses the raw ruler — without memory there is nothing to hold", () => {
    expect(resolveBand(85, null)).toBe("quente");
    expect(resolveBand(55, null)).toBe("morno");
    expect(resolveBand(10, null)).toBe("frio");
  });

  it("THE OSCILLATING CASE: the card does not flash around the threshold", () => {
    const series = [69, 71, 68, 72, 69, 70];
    let banda: ScoreBand | null = "morno";
    const history: ScoreBand[] = [];
    for (const score of series) {
      banda = resolveBand(score, banda);
      history.push(banda);
    }
    expect(history).toEqual(["morno", "morno", "morno", "morno", "morno", "morno"]);
  });

  it("REAL change crosses the dead band and is registered", () => {


    expect(resolveBand(76, "morno")).toBe("quente");
    expect(resolveBand(34, "morno")).toBe("frio");
  });

  it("the dead zone protects the lane that was already in, in both directions", () => {


    expect(resolveBand(72, "morno")).toBe("morno");
    expect(resolveBand(67, "quente")).toBe("quente");
    expect(resolveBand(42, "frio")).toBe("frio");
    expect(resolveBand(37, "morno")).toBe("morno");
  });

  it("descending from hot to cold straight works when the fall is real", () => {
    expect(resolveBand(20, "quente")).toBe("frio");
  });

  it("the exact limits are not left in limbo — every score has a range", () => {
    for (let score = 0; score <= 100; score++) {
      for (const previous of [null, "frio", "morno", "quente"] as const) {
        const b = resolveBand(score, previous);
        expect(["frio", "morno", "quente"]).toContain(b);
      }
    }
  });

  it("every value of the type has a label — the Record is closed", () => {
    const all: ScoreBand[] = ["frio", "morno", "quente"];
    for (const b of all) {
      expect(SCORE_BAND_LABELS[b]).toBeTruthy();

      expect(SCORE_BAND_LABELS[b]).not.toBe(b);
    }
    expect(Object.keys(SCORE_BAND_LABELS).sort()).toEqual(all.sort());
  });
});

describe("the fall of two lanes (defect found by the coherence invariant)", () => {
  it("heat that drops to the cold zone does NOT become hot", () => {
    expect(resolveBand(36, "quente")).toBe("morno");
  });

  it("the fall that confirms THE TWO borders goes to the end", () => {
    expect(resolveBand(20, "quente")).toBe("frio");
  });

  it("climb two steps at once to the CONFIRMED step", () => {
    expect(resolveBand(70, "frio")).toBe("morno");
    expect(resolveBand(80, "frio")).toBe("quente");
  });

  it("a track's output is measured at ITS threshold, not that of the destination track", () => {

    expect(resolveBand(66, "quente")).toBe("quente");

    expect(resolveBand(64, "quente")).toBe("morno");

    expect(resolveBand(34, "morno")).toBe("frio");
    expect(resolveBand(36, "morno")).toBe("morno");
  });

  it("going up also respects the boundary of the NOVA lane", () => {
    expect(resolveBand(44, "frio")).toBe("frio");
    expect(resolveBand(45, "frio")).toBe("morno");
    expect(resolveBand(74, "morno")).toBe("morno");
    expect(resolveBand(75, "morno")).toBe("quente");
  });
});
