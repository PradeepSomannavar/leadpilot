import { describe, expect, it } from "vitest";

import {
  MAX_REOPEN_DAYS,
  MIN_REOPEN_DAYS,
  DEFAULT_REOPEN_DAYS,
  daysToReopenLostDeal,
  lostWithinWindow,
} from "@/lib/leads/janela-do-perdido";

const NOW = new Date("2026-11-05T12:00:00.000Z");

describe("daysToReopenLost — the option, or null when it is off", () => {
  it("missing key is OFF — all funnel today falls here", () => {
    expect(daysToReopenLostDeal({})).toBeNull();
    expect(daysToReopenLostDeal(null)).toBeNull();
    expect(daysToReopenLostDeal(undefined)).toBeNull();
  });

  it("`0` is OFF, do not 'reopen today's'", () => {
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: 0 })).toBeNull();
  });

  it("value within the range is the configured number", () => {
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: MIN_REOPEN_DAYS })).toBe(1);
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: DEFAULT_REOPEN_DAYS })).toBe(30);
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: MAX_REOPEN_DAYS })).toBe(3650);
  });

  it("out of range, fractional or text DOES NOT open any window", () => {


    expect(daysToReopenLostDeal({ reabrir_perdido_dias: -1 })).toBeNull();
    expect(
      daysToReopenLostDeal({ reabrir_perdido_dias: MAX_REOPEN_DAYS + 1 }),
    ).toBeNull();
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: 1.5 })).toBeNull();
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: "30" })).toBeNull();
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: null })).toBeNull();
    expect(daysToReopenLostDeal({ reabrir_perdido_dias: true })).toBeNull();
  });
});

describe("lostInsideTheWindow — the date of the loss, against the window", () => {
  it("lost 5 minutes ago is within 30 days", () => {
    expect(lostWithinWindow("2026-11-05T11:55:00.000Z", 30, NOW)).toBe(true);
  });

  it("lost 60 days ago is OUT of 30 — this is the case where the issue requires creating a new card", () => {
    expect(lostWithinWindow("2026-09-06T12:00:00.000Z", 30, NOW)).toBe(false);
  });

  it("the limit is INCLUSIVE: exactly 30 days ago it still reopens", () => {
    expect(lostWithinWindow("2026-10-06T12:00:00.000Z", 30, NOW)).toBe(true);
    expect(lostWithinWindow("2026-10-06T11:59:59.999Z", 30, NOW)).toBe(false);
  });

  it("missing or illegible date counts as OUT — recency is not invented", () => {
    expect(lostWithinWindow(null, 30, NOW)).toBe(false);
    expect(lostWithinWindow(undefined, 30, NOW)).toBe(false);
    expect(lostWithinWindow("ontem", 30, NOW)).toBe(false);
  });
});
