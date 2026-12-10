import { describe, expect, it } from "vitest";
import { appointmentTab, dayInTimeZone, calendarDirectionForDay } from "./navigate-calendar";

const HISTORICAL = ["2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31"];

describe("recapturing an appointment outside the current week", () => {
  it("moves back from November to October and finds the past appointment without depending on tomorrow", () => {
    const target = dayInTimeZone("2026-10-27T12:30:00Z", "America/Sao_Paulo");
    const after = ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"];
    expect(calendarDirectionForDay(after, target)).toBe("anterior");
    expect(calendarDirectionForDay(["2026-11-01", "2026-11-07"], target)).toBe("anterior");
    expect(calendarDirectionForDay(HISTORICAL, target)).toBeNull();
    expect(appointmentTab("2026-10-27T12:30:00Z", "confirmed", Date.parse("2026-11-10T12:00:00Z"))).toBe("passados");
  });
  it("advances to another week across a year boundary without interpreting the translated label", () => {
    expect(calendarDirectionForDay(HISTORICAL, "2026-11-01")).toBe("seguinte");
    expect(calendarDirectionForDay(["2026-12-27", "2027-01-02"], "2027-01-03")).toBe("seguinte");
    expect(calendarDirectionForDay(["2027-01-03", "2027-01-09"], "2026-12-31")).toBe("anterior");
    expect(appointmentTab("2026-10-27T12:30:00Z", "confirmed", Date.parse("2026-10-26T12:00:00Z"))).toBe("proximos");
  });
  it("respects the local day and tabs that take precedence over past/future", () => {
    expect(dayInTimeZone("2026-11-01T01:00:00Z", "America/Sao_Paulo")).toBe("2026-10-31");
    expect(appointmentTab("2026-10-27T12:30:00Z", "pending", Date.parse("2026-11-10T12:00:00Z"))).toBe("aguardando");
    expect(appointmentTab("2026-12-27T12:30:00Z", "cancelled", Date.parse("2026-11-10T12:00:00Z"))).toBe("cancelados");
  });
  it("fails if the grid reports no dates or omits a day within the period", () => {
    expect(() => calendarDirectionForDay([], "2026-10-27")).toThrow();
    expect(() => calendarDirectionForDay(["27 de outubro"], "2026-10-27")).toThrow();
    expect(() => calendarDirectionForDay(["2026-10-25", "2026-10-31"], "2026-10-27")).toThrow();
  });
});
