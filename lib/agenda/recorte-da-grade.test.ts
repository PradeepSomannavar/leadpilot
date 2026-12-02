import { describe, expect, it } from "vitest";

import { diasDoRecorte, recorteDaGrade } from "./recorte-da-grade";

const day = (a: number, m: number, d: number, h = 0) => new Date(a, m - 1, d, h);

describe("grid range", () => {
  it("Month view fetches adjacent-month days it draws (30/09 in the October grid)", () => {
    const { de: from, ate: until } = recorteDaGrade("mes", day(2026, 10, 1, 12));
    expect(from).toEqual(day(2026, 9, 27));
    expect(until).toEqual(day(2026, 11, 8));
    const appointment = day(2026, 9, 30, 15);
    expect(appointment >= from && appointment < until).toBe(true);
  });

  it("a week runs Sunday to Sunday", () => {
    expect(recorteDaGrade("semana", day(2026, 10, 1, 12))).toEqual({
      de: day(2026, 9, 27),
      ate: day(2026, 10, 4),
    });
  });

  it("a day is the day itself", () => {
    expect(recorteDaGrade("dia", day(2026, 10, 1, 12))).toEqual({
      de: day(2026, 10, 1),
      ate: day(2026, 10, 2),
    });
  });
});

describe("range days", () => {
  it("returns the first and last drawn days in each view", () => {
    const anchor = day(2026, 10, 1, 12);
    expect(diasDoRecorte("dia", anchor)).toEqual({ de: "2026-10-01", ate: "2026-10-01" });
    expect(diasDoRecorte("semana", anchor)).toEqual({ de: "2026-09-27", ate: "2026-10-03" });
    expect(diasDoRecorte("mes", anchor)).toEqual({ de: "2026-09-27", ate: "2026-11-07" });
  });
});
