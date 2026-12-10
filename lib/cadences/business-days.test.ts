import { describe, expect, it } from "vitest";

import { advanceBusinessDays, isBrazilianBusinessDay } from "./business-days";

describe("avancarDiasUteis", () => {
  it.each([
    ["sexta à noite em São Paulo", "2026-11-14T01:30:00.000Z", "America/Sao_Paulo", "2026-11-17T01:30:00.000Z"],
    ["sexta de madrugada em Tóquio", "2026-01-08T15:30:00.000Z", "Asia/Tokyo", "2026-01-11T15:30:00.000Z"],
    ["feriado de 20/11 no calendário local", "2026-11-20T01:30:00.000Z", "America/Sao_Paulo", "2026-11-24T01:30:00.000Z"],
    ["virada de horário de verão", "2026-03-06T19:37:12.345Z", "America/New_York", "2026-03-09T18:37:12.345Z"],
  ])("preserves local time and calendar: %s", (_case, from, timezone, expected) => {
    expect(advanceBusinessDays(new Date(from), 1, timezone).toISOString()).toBe(expected);
  });

  it("preserves seconds and milliseconds when advancing without offset changes", () => {
    const from = new Date("2026-01-05T17:37:12.345Z");
    expect(advanceBusinessDays(from, 1, "America/Sao_Paulo").toISOString()).toBe("2026-01-06T17:37:12.345Z");
    expect(from.toISOString()).toBe("2026-01-05T17:37:12.345Z");
  });

  it("skips weekends", () => {

    const friday = new Date("2026-01-02T14:00:00.000Z");
    const result = advanceBusinessDays(friday, 1);
    expect(result.toISOString()).toBe("2026-01-05T14:00:00.000Z");
  });

  it("preserves exact time rather than resetting to midnight", () => {
    const start = new Date("2026-01-05T09:37:12.000Z");
    const result = advanceBusinessDays(start, 2);
    expect(result.toISOString()).toBe("2026-01-07T09:37:12.000Z");
  });

  it("skips the January 1 national holiday", () => {
    const dec31 = new Date("2025-12-31T10:00:00.000Z");
    const result = advanceBusinessDays(dec31, 1);
    expect(result.toISOString()).toBe("2026-01-02T10:00:00.000Z");
  });

  it("zero business days leave the date unchanged", () => {
    const now = new Date("2026-01-05T12:00:00.000Z");
    expect(advanceBusinessDays(now, 0).toISOString()).toBe(now.toISOString());
  });
});

describe("eDiaUtilBR", () => {
  it("Saturday and Sunday are not business days", () => {
    expect(isBrazilianBusinessDay(new Date("2026-01-03T12:00:00.000Z"))).toBe(false);
    expect(isBrazilianBusinessDay(new Date("2026-01-04T12:00:00.000Z"))).toBe(false);
  });

  it("ordinary weekdays are business days", () => {
    expect(isBrazilianBusinessDay(new Date("2026-01-05T12:00:00.000Z"))).toBe(true);
  });
});
