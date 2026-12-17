import { describe, expect, it } from "vitest";

import { fullDateAndTime, shortTime } from "./time-short";
import { localeDeData } from "./dates";

const PT = localeDeData("en");
const NOW = new Date("2026-11-07T15:00:00");

describe("horaCurta — conversation-row timestamps", () => {
  it("same-day rows show TIME to reveal recent replies", () => {
    expect(shortTime("2026-11-07T09:41:00", PT, NOW)).toBe("09:41");
  });

  it("same-week rows show elapsed DISTANCE rather than past-day time", () => {
    const label = shortTime("2026-11-04T09:41:00", PT, NOW);
    expect(label).toMatch(/3/);
    expect(label).not.toMatch(/:/);
  });

  it("older rows show short DATE", () => {
    expect(shortTime("2026-10-28T09:41:00", PT, NOW)).toBe("28/10");
  });


  it("missing/invalid dates never invent row text", () => {
    expect(shortTime(null, PT, NOW)).toBe("");
    expect(shortTime(undefined, PT, NOW)).toBe("");
    expect(shortTime("não é data", PT, NOW)).toBe("");
  });
});

describe("dataEHoraCompletas — hover detail", () => {
  it("includes day omitted by short labels", () => {
    expect(fullDateAndTime("2026-10-28T09:41:00", PT)).toBe("28/10/2026 09:41");
  });

  it("absent dates return empty, never Invalid Date", () => {
    expect(fullDateAndTime(null, PT)).toBe("");
    expect(fullDateAndTime("x", PT)).toBe("");
  });
});
