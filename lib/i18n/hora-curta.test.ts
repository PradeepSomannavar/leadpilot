import { describe, expect, it } from "vitest";

import { dataEHoraCompletas, horaCurta } from "./hora-curta";
import { localeDeData } from "./datas";

const PT = localeDeData("en");
const NOW = new Date("2026-11-07T15:00:00");

describe("horaCurta — conversation-row timestamps", () => {
  it("same-day rows show TIME to reveal recent replies", () => {
    expect(horaCurta("2026-11-07T09:41:00", PT, NOW)).toBe("09:41");
  });

  it("same-week rows show elapsed DISTANCE rather than past-day time", () => {
    const label = horaCurta("2026-11-04T09:41:00", PT, NOW);
    expect(label).toMatch(/3/);
    expect(label).not.toMatch(/:/);
  });

  it("older rows show short DATE", () => {
    expect(horaCurta("2026-10-28T09:41:00", PT, NOW)).toBe("28/10");
  });


  it("missing/invalid dates never invent row text", () => {
    expect(horaCurta(null, PT, NOW)).toBe("");
    expect(horaCurta(undefined, PT, NOW)).toBe("");
    expect(horaCurta("não é data", PT, NOW)).toBe("");
  });
});

describe("dataEHoraCompletas — hover detail", () => {
  it("includes day omitted by short labels", () => {
    expect(dataEHoraCompletas("2026-10-28T09:41:00", PT)).toBe("28/10/2026 09:41");
  });

  it("absent dates return empty, never Invalid Date", () => {
    expect(dataEHoraCompletas(null, PT)).toBe("");
    expect(dataEHoraCompletas("x", PT)).toBe("");
  });
});
