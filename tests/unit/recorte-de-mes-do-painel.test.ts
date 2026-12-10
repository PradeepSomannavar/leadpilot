import { describe, expect, it } from "vitest";

import {
  monthsBetween,
  monthFromKey,
  gridMonth,
  nextMonth,
} from "../e2e/helpers/calendar-month-with-slot";

describe("month that the mini-calendar is drawing", () => {
  it("October 2026 starts on the grid on 9/27, and the month on screen is OCTOBER", () => {
    expect(gridMonth("2026-09-27")).toBe("2026-10");
  });

  it("when the 1st falls on Sunday, the first cell is already the month on screen", () => {

    expect(gridMonth("2026-11-01")).toBe("2026-11");
  });

  it("walks up to seven days: August 2026 starts on the grid on 7/26", () => {
    expect(gridMonth("2026-07-26")).toBe("2026-08");
  });

  it("gets through the year without missing a month", () => {

    expect(gridMonth("2026-12-27")).toBe("2027-01");
  });

  it("do not confuse the tip of the following month with the month on screen", () => {

    expect(monthFromKey("2026-12-01")).toBe("2026-12");
    expect(gridMonth("2026-11-01")).toBe("2026-11");
  });
});

describe("navigation between months", () => {
  it("counts whole months both ways", () => {
    expect(monthsBetween("2026-10", "2026-11")).toBe(1);
    expect(monthsBetween("2026-10", "2026-08")).toBe(-2);
    expect(monthsBetween("2026-10", "2026-10")).toBe(0);
  });

  it("crosses the turn of the year", () => {
    expect(monthsBetween("2026-12", "2027-01")).toBe(1);
    expect(nextMonth("2026-12")).toBe("2027-01");
    expect(nextMonth("2026-10")).toBe("2026-11");
  });
});
