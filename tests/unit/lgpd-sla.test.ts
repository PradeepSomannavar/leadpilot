
import { describe, it, expect } from "vitest";
import { computeDueAt } from "@/lib/lgpd/sla";
import {
  HOLIDAYS_BR_ISO,
  PRIMEIRO_ANO_COBERTO,
  PRIMEIRO_ANO_DA_CONSCIENCIA_NEGRA,
  ULTIMO_ANO_COBERTO,
  feriadosDoBrasilDoAno,
} from "@/lib/lgpd/holidays-br";

/** Parse a YYYY-MM-DD string as a UTC Date */
function d(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** Format a Date back to YYYY-MM-DD (UTC) for assertions */
function fmt(date: Date): string {
  return date.toISOString().slice(0, 10);
}

describe("computeDueAt — business day SLA calculator", () => {

  it("simple: Mon + 5 business days = next Mon (skips weekend)", () => {
    // 2026-05-04 is Monday; +5 business days = Mon 2026-05-11
    expect(fmt(computeDueAt(d("2026-05-04"), 5))).toBe("2026-05-11");
  });

  it("simple: Wed + 3 business days = Mon (skips weekend)", () => {
    // 2026-05-06 is Wed; +3 = Mon 2026-05-11 (Thu, Fri, Mon)
    expect(fmt(computeDueAt(d("2026-05-06"), 3))).toBe("2026-05-11");
  });

  it("simple: Fri + 2 business days = Tue (skips Sat+Sun)", () => {
    // 2026-05-08 is Fri; +2 = Mon 2026-05-11 and Tue 2026-05-12
    expect(fmt(computeDueAt(d("2026-05-08"), 2))).toBe("2026-05-12");
  });

  it("simple: Tue + 1 business day = Wed", () => {
    // 2026-05-05 is Tue; +1 = Wed 2026-05-06
    expect(fmt(computeDueAt(d("2026-05-05"), 1))).toBe("2026-05-06");
  });

  it("simple: Thu + 10 business days = Thu+2w (spans a weekend)", () => {
    // 2026-05-07 (Thu) + 10 business days: Fri, Mon, Tue, Wed, Thu, Fri, Mon, Tue, Wed, Thu
    // = Thu 2026-05-21
    expect(fmt(computeDueAt(d("2026-05-07"), 10))).toBe("2026-05-21");
  });

  it("start on Saturday: counting begins next Monday", () => {
    expect(fmt(computeDueAt(d("2026-05-09"), 15))).toBe("2026-06-01");
  });

  it("2026-04-29 (Wed) + 15 working days: skip Labor Day 01-05", () => {
    expect(fmt(computeDueAt(d("2026-04-29"), 15))).toBe("2026-05-21");
  });

  it("2026-04-30 (Thu) + 15 working days skip 01/05 holiday + weekend", () => {
    expect(fmt(computeDueAt(d("2026-04-30"), 15))).toBe("2026-05-22");
  });

  it("2026-12-23 (Wed) + 15 useful Christmas + New Year skips", () => {
    expect(fmt(computeDueAt(d("2026-12-23"), 15))).toBe("2027-01-15");
  });

  it("2026-02-13 (Fri) + 15 useful skips Carnival 16-17/02", () => {
    expect(fmt(computeDueAt(d("2026-02-13"), 15))).toBe("2026-03-10");
  });

  it("HOLIDAYS_BR_ISO covers 12 holidays per year until 2023 and 13 from 2024 onwards (#2413, #2421)", () => {
    const yearsOf12 = PRIMEIRO_ANO_DA_CONSCIENCIA_NEGRA - PRIMEIRO_ANO_COBERTO;
    const yearsOf13 = ULTIMO_ANO_COBERTO - PRIMEIRO_ANO_DA_CONSCIENCIA_NEGRA + 1;
    expect(HOLIDAYS_BR_ISO).toHaveLength(12 * yearsOf12 + 13 * yearsOf13);

    for (const data of ["2026-01-01", "2026-04-21", "2026-09-07", "2026-12-25"]) {
      expect(HOLIDAYS_BR_ISO).toContain(data);
    }
  });

  it("the calculation reproduces the five years that the list had at hand (#2413)", () => {


    const known: Array<[number, string, string, string, string]> = [
      [2026, "2026-02-16", "2026-02-17", "2026-04-03", "2026-06-04"],
      [2027, "2027-02-08", "2027-02-09", "2027-03-26", "2027-05-27"],
      [2028, "2028-02-28", "2028-02-29", "2028-04-14", "2028-06-15"],
      [2029, "2029-02-12", "2029-02-13", "2029-03-30", "2029-05-31"],
      [2030, "2030-03-04", "2030-03-05", "2030-04-19", "2030-06-20"],
    ];
    for (const [year, second, tuesday, fridaySaint, bodyOfDeus] of known) {
      const holidays = feriadosDoBrasilDoAno(year);
      expect(holidays).toHaveLength(13);
      expect(holidays).toContain(second);
      expect(holidays).toContain(tuesday);
      expect(holidays).toContain(fridaySaint);
      expect(holidays).toContain(bodyOfDeus);
    }
  });

  it("the open deadline at the end of 2030 skips January 1, 2031 (#2413)", () => {

    expect(computeDueAt(d("2030-12-20"), 7).toISOString().slice(0, 10)).toBe("2031-01-02");
  });

  it("coverage reaches the current year + 2 — otherwise the term counts without holidays (#2413)", () => {
    const target = new Date().getFullYear() + 2;
    expect(ULTIMO_ANO_COBERTO).toBeGreaterThanOrEqual(target);
    expect(HOLIDAYS_BR_ISO).toContain(`${target}-12-25`);
    expect(feriadosDoBrasilDoAno(target)).toHaveLength(13);
  });

  it("11/20 is a holiday from 2024 onwards, not before (#2421)", () => {
    expect(PRIMEIRO_ANO_DA_CONSCIENCIA_NEGRA).toBe(2024);
    expect(HOLIDAYS_BR_ISO).not.toContain("2023-11-20");
    expect(feriadosDoBrasilDoAno(2023)).toHaveLength(12);
    for (const year of [2024, 2026, 2030, 2100]) {
      expect(HOLIDAYS_BR_ISO).toContain(`${year}-11-20`);
    }
  });

  it("the D+7 that crosses 11/20/2026 (Friday) expires one day later (#2421)", () => {


    expect(fmt(computeDueAt(d("2026-11-16"), 7))).toBe("2026-11-26");
  });

  it("the D+7 that crosses 11/20/2023 DOES NOT change — the law is from December 2023 (#2421)", () => {


    expect(fmt(computeDueAt(d("2023-11-16"), 7))).toBe("2023-11-27");
  });

  it("three years after 2030, anchored on Easter from the Census table (#2413)", () => {


    const ancorados: Array<[number, string, string, string, string]> = [
      [2031, "2031-02-24", "2031-02-25", "2031-04-11", "2031-06-12"],
      [2035, "2035-02-05", "2035-02-06", "2035-03-23", "2035-05-24"],
      [2038, "2038-03-08", "2038-03-09", "2038-04-23", "2038-06-24"],
    ];
    for (const [year, second, tuesday, fridaySaint, bodyOfDeus] of ancorados) {

      for (const day of [`${year}-01-01`, second, tuesday, fridaySaint, bodyOfDeus]) {
        expect(HOLIDAYS_BR_ISO).toContain(day);
      }
      const holidays = feriadosDoBrasilDoAno(year);
      expect(holidays).toContain(second);
      expect(holidays).toContain(tuesday);
      expect(holidays).toContain(fridaySaint);
      expect(holidays).toContain(bodyOfDeus);
    }
  });
});
