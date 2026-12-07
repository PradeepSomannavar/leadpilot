import { describe, expect, it } from "vitest";

import { recurrenceEnd } from "@/lib/financeiro/recorrencia-do-negocio";

import { monthAccountingPeriod, isWithinDeadline } from "./route";

describe("competenciaDoMes", () => {
  it("the day exists in the month, and it is that one", () => {
    expect(monthAccountingPeriod(2026, 9, 10)).toBe("2026-09-10");
  });

  it("day 31 in a 30-day month falls on day 30", () => {
    expect(monthAccountingPeriod(2026, 9, 31)).toBe("2026-09-30");
  });

  it("day 31 in a regular February falls on day 28", () => {
    expect(monthAccountingPeriod(2026, 2, 31)).toBe("2026-02-28");
  });

  it("day 30 in a LEAP February falls on day 29", () => {
    // 2028 is a leap year. If the implementation used a fixed 28 for February, this
    // case would go unnoticed and it would charge a day early every four years.
    expect(monthAccountingPeriod(2028, 2, 30)).toBe("2028-02-29");
  });

  it("day 31 in a 31-day month stays 31", () => {
    expect(monthAccountingPeriod(2026, 1, 31)).toBe("2026-01-31");
    expect(monthAccountingPeriod(2026, 12, 31)).toBe("2026-12-31");
  });

  it("day 1 is always day 1", () => {
    expect(monthAccountingPeriod(2026, 2, 1)).toBe("2026-02-01");
  });

  it("the month and the day come out with two digits — it is a date headed for a date column", () => {
    // Without the padding, "2026-2-5" isn't an ISO date and Postgres would refuse it (or,
    // worse, some layer would read it differently).
    expect(monthAccountingPeriod(2026, 2, 5)).toBe("2026-02-05");
  });

  it("December does not turn into January of the following year", () => {
    // The last-day calculation uses day 0 of the FOLLOWING month, and this is exactly where
    // que um off-by-one viraria 2027-01-31.
    expect(monthAccountingPeriod(2026, 12, 31)).toBe("2026-12-31");
  });
});

describe("dentroDoPrazo — the template stops at the contract's last month (#3602, doc 312)", () => {
  it("without ends_on, every month is generated (hand-typed template)", () => {
    expect(isWithinDeadline("2099-12-05", null)).toBe(true);
  });

  it("a 12-month contract won in November generates 12 periods and stops", () => {
    const end = recurrenceEnd(12, 31, new Date("2026-11-20T12:00:00Z"));
    expect(end).toBe("2027-10-31");

    const generated: string[] = [];
    for (let i = 0; i < 24; i += 1) {
      const year = 2026 + Math.floor((10 + i) / 12);
      const month = ((10 + i) % 12) + 1;
      const competencia = monthAccountingPeriod(year, month, 31);
      if (isWithinDeadline(competencia, end)) generated.push(competencia);
    }
    expect(generated).toHaveLength(12);
    expect(generated[0]).toBe("2026-11-30");
    expect(generated.at(-1)).toBe("2027-10-31");
  });
});
