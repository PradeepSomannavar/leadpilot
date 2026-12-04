import { describe, expect, it } from "vitest";

import { estaDePlantao, isAttendantEligible, isWithinSchedule } from "./eligibility";
import { availabilityScheduleSchema } from "@/lib/schemas/routing";

const MON_1400_BRT = new Date("2026-07-13T17:00:00Z");
const MON_1900_BRT = new Date("2026-07-13T22:00:00Z");

const schedule8to18Mon = availabilityScheduleSchema.parse({
  timezone: "America/Sao_Paulo",
  windows: [{ dow: 1, start: "08:00", end: "18:00" }],
});

describe("isWithinSchedule — timezone-aware", () => {
  it("Inside Monday 08–18 window at 14:00 BRT returns true", () => {
    expect(isWithinSchedule(schedule8to18Mon, MON_1400_BRT)).toBe(true);
  });

  it("Outside Monday 08–18 window at 19:00 BRT returns false", () => {
    expect(isWithinSchedule(schedule8to18Mon, MON_1900_BRT)).toBe(false);
  });

  it("Tuesday with only a Monday window returns false", () => {
    const tue1400 = new Date("2026-07-14T17:00:00Z");
    expect(isWithinSchedule(schedule8to18Mon, tue1400)).toBe(false);
  });

  it("Empty default windows impose no restrictions: 24/7 returns true", () => {
    expect(isWithinSchedule({ timezone: "America/Sao_Paulo", windows: [] }, MON_1900_BRT)).toBe(
      true,
    );
  });
});

describe("isAttendantEligible — available, scheduled and with capacity (§5)", () => {
  const base = { isAvailable: true, capacity: 5, currentLoad: 2, schedule: schedule8to18Mon };

  it("Available within schedule with capacity 2/5 is eligible", () => {
    expect(isAttendantEligible(base, MON_1400_BRT)).toBe(true);
  });

  it("Outside schedule at Monday 19:00 is NOT eligible", () => {
    expect(isAttendantEligible(base, MON_1900_BRT)).toBe(false);
  });

  it("Full load 5 with capacity 5 is NOT eligible", () => {
    expect(isAttendantEligible({ ...base, currentLoad: 5 }, MON_1400_BRT)).toBe(false);
  });

  it("Load 6 exceeding capacity 5 is NOT eligible", () => {
    expect(isAttendantEligible({ ...base, currentLoad: 6 }, MON_1400_BRT)).toBe(false);
  });

  it("Offline is_available=false is NOT eligible despite schedule and capacity", () => {
    expect(isAttendantEligible({ ...base, isAvailable: false }, MON_1400_BRT)).toBe(false);
  });
});

describe("On-duty rules with injected clock", () => {
  const SCHEDULE = {
    timezone: "America/Sao_Paulo",
    windows: [{ dow: 1, start: "08:00", end: "18:00" }],
  };
  const INSIDE = new Date("2026-09-14T15:00:00Z");
  const OUTSIDE = new Date("2026-09-15T01:00:00Z");

  it("Disabled availability overrides all schedules as a human decision", () => {
    expect(estaDePlantao({ isAvailable: false, schedule: SCHEDULE }, INSIDE)).toBe(false);
    expect(estaDePlantao({ isAvailable: false, schedule: null }, INSIDE)).toBe(false);
  });

  it("Enabled WITHOUT a published schedule means 24/7", () => {
    expect(estaDePlantao({ isAvailable: true, schedule: null }, INSIDE)).toBe(true);
    expect(estaDePlantao({ isAvailable: true, schedule: null }, OUTSIDE)).toBe(true);
    expect(estaDePlantao({ isAvailable: true, schedule: { timezone: "America/Sao_Paulo", windows: [] } }, OUTSIDE)).toBe(true);
  });

  it("Enabled WITH schedule means on inside it", () => {
    expect(estaDePlantao({ isAvailable: true, schedule: SCHEDULE }, INSIDE)).toBe(true);
  });

  it("Enabled WITH schedule means off outside it without manual disabling", () => {
    expect(estaDePlantao({ isAvailable: true, schedule: SCHEDULE }, OUTSIDE)).toBe(false);
  });

  it("AUTOMATIC REACTIVATION: the SAME database row gives different answers at two instants", () => {
    const row = { isAvailable: true, schedule: SCHEDULE };
    expect(estaDePlantao(row, OUTSIDE)).toBe(false);
    expect(estaDePlantao(row, new Date("2026-09-21T12:00:00Z"))).toBe(true);
  });

  it("Uses the SAME router calculation without capacity so screen and engine agree", () => {
    for (const [rowLocal, now] of [
      [{ isAvailable: true, schedule: SCHEDULE }, INSIDE],
      [{ isAvailable: true, schedule: SCHEDULE }, OUTSIDE],
      [{ isAvailable: false, schedule: SCHEDULE }, INSIDE],
      [{ isAvailable: true, schedule: null }, OUTSIDE],
    ] as const) {
      expect(
        isAttendantEligible({ ...rowLocal, capacity: 5, currentLoad: 0 }, now),
        JSON.stringify({ linha: rowLocal, now }),
      ).toBe(estaDePlantao(rowLocal, now));
    }
  });
});
