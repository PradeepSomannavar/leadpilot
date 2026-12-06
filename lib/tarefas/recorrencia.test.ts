import { describe, expect, it } from "vitest";

import { normalizeRule, nextOccurrence } from "./recorrencia";

const SECOND_9_H_BRASILIA = new Date("2026-11-16T12:00:00.000Z");

const EVERY_SECOND_AS_9_H = { dias: [1], hora: 9, ativa: true };

describe("Normalize recurrence rule", () => {
  it("Reads the rule exactly as the screen saves it", () => {
    expect(normalizeRule({ dias: [5, 1, 1], hora: 9, ativa: true })).toEqual({
      dias: [1, 5],
      hora: 9,
      ativa: true,
    });
  });

  it("Missing, null or malformed values are NOT recurring series", () => {
    expect(normalizeRule(null)).toBeNull();
    expect(normalizeRule(undefined)).toBeNull();
    expect(normalizeRule("segunda")).toBeNull();
    expect(normalizeRule([1, 9])).toBeNull();
  });

  it("Invalid weekday/hour or empty list invalidates ONLY this series", () => {
    expect(normalizeRule({ dias: [7], hora: 9, ativa: true })).toBeNull();
    expect(normalizeRule({ dias: [1], hora: 24, ativa: true })).toBeNull();
    expect(normalizeRule({ dias: [1], hora: "9" })).toBeNull();
    expect(normalizeRule({ dias: [], hora: 9 })).toBeNull();
    expect(normalizeRule({ dias: [-1, 2.5], hora: 9 })).toBeNull();
  });

  it("Only false disables; every other value keeps the series enabled", () => {
    expect(normalizeRule({ dias: [1], hora: 9 })?.ativa).toBe(true);
    expect(normalizeRule({ dias: [1], hora: 9, ativa: "false" })?.ativa).toBe(true);
    expect(normalizeRule({ dias: [1], hora: 9, ativa: false })?.ativa).toBe(false);
  });
});

describe("Next occurrence — Mondays at 9", () => {
  it("Before Monday 9, the next occurrence is the SAME Monday at 9", () => {
    const now = new Date("2026-11-16T11:00:00.000Z");
    expect(nextOccurrence(EVERY_SECOND_AS_9_H, now, "America/Sao_Paulo")?.toISOString()).toBe(
      "2026-11-16T12:00:00.000Z",
    );
  });

  it("Exactly Monday 9, the next is NEXT MONDAY, never the same instant", () => {
    expect(
      nextOccurrence(EVERY_SECOND_AS_9_H, SECOND_9_H_BRASILIA, "America/Sao_Paulo")?.toISOString(),
    ).toBe("2026-11-23T12:00:00.000Z");
  });

  it("From Wednesday, the next occurrence is next Monday", () => {
    const wednesday = new Date("2026-11-18T15:00:00.000Z");
    expect(nextOccurrence(EVERY_SECOND_AS_9_H, wednesday, "America/Sao_Paulo")?.toISOString()).toBe(
      "2026-11-23T12:00:00.000Z",
    );
  });

  it("With two selected days, chooses the NEXT one", () => {
    const tuesdayAndFriday = { dias: [2, 5], hora: 9, ativa: true };
    const second = new Date("2026-11-16T15:00:00.000Z");
    expect(nextOccurrence(tuesdayAndFriday, second, "America/Sao_Paulo")?.toISOString()).toBe(
      "2026-11-17T12:00:00.000Z",
    );
  });

  it("Disabled series have no next occurrence", () => {
    expect(
      nextOccurrence({ ...EVERY_SECOND_AS_9_H, ativa: false }, SECOND_9_H_BRASILIA, "America/Sao_Paulo"),
    ).toBeNull();
  });
});

describe("Next occurrence — ORGANIZATION timezone", () => {
  it("Changing timezone changes the INSTANT but preserves wall-clock time", () => {
    const nowLocal = new Date("2026-11-16T00:00:00.000Z");
    expect(nextOccurrence(EVERY_SECOND_AS_9_H, nowLocal, "America/Sao_Paulo")?.toISOString()).toBe(
      "2026-11-16T12:00:00.000Z",
    );
    expect(nextOccurrence(EVERY_SECOND_AS_9_H, nowLocal, "America/Manaus")?.toISOString()).toBe(
      "2026-11-16T13:00:00.000Z",
    );
  });

  it("Weekday follows the organization clock, not the server", () => {
    const nowLocal2 = new Date("2026-11-17T02:00:00.000Z");
    expect(nextOccurrence(EVERY_SECOND_AS_9_H, nowLocal2, "America/Sao_Paulo")?.toISOString()).toBe(
      "2026-11-23T12:00:00.000Z",
    );
  });
});
