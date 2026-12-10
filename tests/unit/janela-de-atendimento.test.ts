import { describe, expect, it } from "vitest";

import {
  readCustomerServiceWindow,
  msUntilWindowOpens,
  type CustomerServiceWindow,
} from "@/lib/agent-engine/agent/customer-service-window";

const SALES: CustomerServiceWindow = {
  timezone: "America/Sao_Paulo",
  start: "08:00",
  end: "18:00",
  weekdays: [1, 2, 3, 4, 5],
};

const triggerWith = (bh: unknown) => ({ events: ["message"], filters: { business_hours: bh } });


const tuesday = (hhmm: string) => new Date(`2026-08-18T${hhmm}:00-03:00`);

describe("readCustomerServiceWindow", () => {
  it("reads the window declared in the published version", () => {
    expect(readCustomerServiceWindow(triggerWith(SALES))).toEqual(SALES);
  });

  it("no business_hours is no window (always open)", () => {
    expect(readCustomerServiceWindow(triggerWith(null))).toBeNull();
    expect(readCustomerServiceWindow({ events: ["message"] })).toBeNull();
    expect(readCustomerServiceWindow(null)).toBeNull();
  });

  it("OPEN FAILURE in broken config — never becomes a gag", () => {
    const broken: unknown[] = [
      { ...SALES, timezone: "Marte/Olympus" },
      { ...SALES, start: "8h" },
      { ...SALES, weekdays: [] },
      { ...SALES, weekdays: [9, -1] },
      { ...SALES, start: "22:00", end: "02:00" },
      { ...SALES, start: "18:00", end: "18:00" },
    ];
    for (const bh of broken) {
      expect(readCustomerServiceWindow(triggerWith(bh))).toBeNull();
    }
  });
});

describe("msUntilWindowOpens", () => {
  it("inside the window returns null (the turn continues)", () => {
    expect(msUntilWindowOpens(SALES, tuesday("09:30"))).toBeNull();
    expect(msUntilWindowOpens(SALES, tuesday("08:00"))).toBeNull();
  });

  it("after closing wait until the next morning", () => {

    expect(msUntilWindowOpens(SALES, tuesday("21:55"))).toBe((10 * 60 + 5) * 60_000);
  });

  it("Before opening, wait until 08:00 on the same day", () => {
    expect(msUntilWindowOpens(SALES, tuesday("06:30"))).toBe(90 * 60_000);
  });

  it("18:00 sharp is already closed (the end is exclusive)", () => {
    expect(msUntilWindowOpens(SALES, tuesday("18:00"))).toBe((14 * 60) * 60_000);
  });

  it("Friday night skips the weekend and falls on Monday", () => {
    const fridayAfternoon = new Date("2026-08-21T19:00:00-03:00");

    expect(msUntilWindowOpens(SALES, fridayAfternoon)).toBe(61 * 60 * 60_000);
  });

  it("the window's time zone is what counts, not the server's", () => {

    expect(msUntilWindowOpens(SALES, new Date("2026-08-18T23:00:00Z"))).toBe(12 * 60 * 60_000);
  });
});
