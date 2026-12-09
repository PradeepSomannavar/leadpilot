import { describe, expect, it } from "vitest";

import { localDayAnchor, todayInTimeZone, seedWeek } from "./semana-semente";
import { localDayISO } from "./fuso";

const SP = "America/Sao_Paulo";

describe("the week the calendar opens", () => {
  it("on Saturday night in São Paulo it is SATURDAY's week, even when UTC is already Sunday", () => {
    const { de: from } = seedWeek(new Date("2026-09-20T00:30:00Z"), SP);
    expect(localDayISO(from, SP)).toBe("2026-09-13");
  });

  it("in the SERVER timezone (UTC), the same instant falls next week — the divergence exists", () => {
    const { de: from } = seedWeek(new Date("2026-09-20T00:30:00Z"), "UTC");
    expect(localDayISO(from, "UTC")).toBe("2026-09-20");
  });

  it("after São Paulo midnight both rules agree again", () => {
    const instant = new Date("2026-09-20T03:30:00Z");
    expect(localDayISO(seedWeek(instant, SP).de, SP)).toBe("2026-09-20");
    expect(localDayISO(seedWeek(instant, "UTC").de, "UTC")).toBe("2026-09-20");
  });

  it("starts Sunday and ends next Sunday exclusively", () => {
    const { de: from, ate: until } = seedWeek(new Date("2026-09-16T15:00:00Z"), SP);
    expect(localDayISO(from, SP)).toBe("2026-09-13");
    expect(localDayISO(until, SP)).toBe("2026-09-20");
    expect(from.getTime()).toBeLessThan(until.getTime());
  });

  it("the week starts at LOCAL MIDNIGHT, not UTC midnight", () => {
    const { de: from } = seedWeek(new Date("2026-09-16T15:00:00Z"), SP);
    expect(from.toISOString()).toBe("2026-09-13T03:00:00.000Z");
  });

  it("crosses daylight-saving transitions without losing or inventing an hour", () => {
    const timezone = "Australia/Sydney";
    const { de: from, ate: until } = seedWeek(new Date("2026-10-06T12:00:00Z"), timezone);
    expect(localDayISO(from, timezone)).toBe("2026-10-04");
    expect(localDayISO(until, timezone)).toBe("2026-10-11");
    const hours = (until.getTime() - from.getTime()) / 3_600_000;
    expect(hours).toBe(167);
  });
});

describe("today in the organization's timezone", () => {
  it("crosses the boundary as a DATE, with the local anchor on the same day", () => {
    const instant = new Date("2026-09-20T00:30:00Z");
    expect(todayInTimeZone(instant, SP)).toBe("2026-09-19");
    expect(todayInTimeZone(instant, "UTC")).toBe("2026-09-20");

    const anchor = localDayAnchor("2026-09-19");
    expect(anchor.getFullYear()).toBe(2026);
    expect(anchor.getMonth()).toBe(8);
    expect(anchor.getDate()).toBe(19);
  });

  it("the anchor is at NOON — midnight would be one step from changing days", () => {
    expect(localDayAnchor("2026-09-19").getHours()).toBe(12);
  });
});
