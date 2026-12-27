import { describe, expect, it } from "vitest";

import { sinceDoBucket } from "@/lib/leads/risk-since";

const T_0 = new Date("2026-07-01T00:00:00Z");
const WINDOW = { coldHours: 24, criticalHours: 72 };
const hoursAfter = (d: Date): number => (d.getTime() - T_0.getTime()) / 3_600_000;
const AFTER = new Date("2027-07-01T00:00:00Z");

describe("sinceDoBucket", () => {
  it("em_risco: account of the CROSSING of the threshold, not the last contact", () => {


    expect(hoursAfter(sinceDoBucket("em_risco", T_0, WINDOW, AFTER))).toBe(24);
  });

  it("critical: counts from the CRITICAL threshold, not from the cold", () => {


    expect(hoursAfter(sinceDoBucket("critico", T_0, WINDOW, AFTER))).toBe(72);
  });

  it("em_voo crossed the cold threshold like any other", () => {


    expect(sinceDoBucket("em_voo", T_0, WINDOW, AFTER)).toEqual(sinceDoBucket("em_risco", T_0, WINDOW, AFTER));
  });

  it("em_dia did not cross anything: the state started in the last interaction", () => {
    expect(sinceDoBucket("em_dia", T_0, WINDOW, AFTER)).toEqual(T_0);
  });

  it("stage window commands — the same silence gives different `since`", () => {
    const clinic = sinceDoBucket("em_risco", T_0, { coldHours: 4, criticalHours: 12 }, AFTER);
    const contract = sinceDoBucket("em_risco", T_0, { coldHours: 168, criticalHours: 504 }, AFTER);
    expect(hoursAfter(clinic)).toBe(4);
    expect(hoursAfter(contract)).toBe(168);
  });

  it("never in the future regarding the intersection itself: bank CHECK charges this", () => {


    const cruzou = sinceDoBucket("em_risco", T_0, WINDOW, AFTER);
    const detectedInSameInstant = new Date(T_0.getTime() + 24 * 3_600_000);
    expect(cruzou.getTime()).toBeLessThanOrEqual(detectedInSameInstant.getTime());
  });
});
