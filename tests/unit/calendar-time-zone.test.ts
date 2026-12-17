import { describe, expect, it } from "vitest";

import {
  localDayOfWeek,
  localDayISO,
  instantFor,
  offsetInMinutes,
  partsInTimeZone,
} from "@/lib/calendar/time-zone";

describe("parteNoFuso — instant → wall time", () => {
  it("reads local time from a UTC instant", () => {
    const p = partsInTimeZone(new Date("2026-03-10T12:00:00Z"), "America/Sao_Paulo");
    expect(p).toEqual({ ano: 2026, mes: 3, dia: 10, hora: 9, minuto: 0, segundo: 0 });
  });

  it("the same instant has different wall time in each time zone", () => {
    const instante = new Date("2026-03-10T12:00:00Z");
    expect(partsInTimeZone(instante, "America/Sao_Paulo").hora).toBe(9);
    expect(partsInTimeZone(instante, "America/Manaus").hora).toBe(8);
    expect(partsInTimeZone(instante, "UTC").hora).toBe(12);
  });

  it("crosses midnight to the previous day when the time zone is negative", () => {
    const p = partsInTimeZone(new Date("2026-03-10T02:00:00Z"), "America/Sao_Paulo");
    expect(`${p.dia}/${p.mes} ${p.hora}h`).toBe("9/3 23h");
  });
});

describe("instantFrom — wall time → instant", () => {
  it("converts 9am in São Paulo to the corresponding UTC instant", () => {
    const t = instantFor({ ano: 2026, mes: 3, dia: 10, hora: 9, minuto: 0 }, "America/Sao_Paulo");
    expect(t.toISOString()).toBe("2026-03-10T12:00:00.000Z");
  });

  it("the same wall time in different time zones gives different instants", () => {
    const parede = { ano: 2026, mes: 3, dia: 10, hora: 9, minuto: 0 };
    expect(instantFor(parede, "America/Sao_Paulo").toISOString()).toBe("2026-03-10T12:00:00.000Z");
    expect(instantFor(parede, "America/Manaus").toISOString()).toBe("2026-03-10T13:00:00.000Z");
    expect(instantFor(parede, "UTC").toISOString()).toBe("2026-03-10T09:00:00.000Z");
  });

  it("round trip: convert and read back returns the same wall time", () => {
    for (const timezone of ["America/Sao_Paulo", "America/Manaus", "America/Santiago", "UTC"]) {
      const parede = { ano: 2026, mes: 7, dia: 15, hora: 14, minuto: 30 };
      const read = partsInTimeZone(instantFor(parede, timezone), timezone);
      expect({ fuso: timezone, ...read }).toEqual({ fuso: timezone, ...parede, segundo: 0 });
    }
  });
});

describe("summer time change", () => {
  it("the SAME time when the wall falls at different times before and after the turn", () => {
    const before = instantFor({ ano: 2018, mes: 11, dia: 3, hora: 12, minuto: 0 }, "America/Sao_Paulo");
    const after = instantFor({ ano: 2018, mes: 11, dia: 5, hora: 12, minuto: 0 }, "America/Sao_Paulo");


    expect(before.toISOString()).toBe("2018-11-03T15:00:00.000Z");
    expect(after.toISOString()).toBe("2018-11-05T14:00:00.000Z");


    expect((after.getTime() - before.getTime()) / 3_600_000).toBe(47);
  });

  it("the offset changes with the date, and is not constant per zone", () => {
    expect(offsetInMinutes(new Date("2018-11-03T15:00:00Z"), "America/Sao_Paulo")).toBe(-180);
    expect(offsetInMinutes(new Date("2018-11-05T14:00:00Z"), "America/Sao_Paulo")).toBe(-120);
    expect(offsetInMinutes(new Date("2026-03-10T12:00:00Z"), "America/Sao_Paulo")).toBe(-180);
  });

  it("time that DOESN'T EXIST (the clock jumped) does not start: it falls in the instant following the turn", () => {

    const t = instantFor({ ano: 2018, mes: 11, dia: 4, hora: 0, minuto: 30 }, "America/Sao_Paulo");
    expect(Number.isNaN(t.getTime())).toBe(false);


    expect(partsInTimeZone(t, "America/Sao_Paulo").hora).toBe(1);
  });

  it("POSITIVE OFFSET: midnight that did not exist cannot fall the day before", () => {
    const t = instantFor({ ano: 2018, mes: 3, dia: 25, hora: 0, minuto: 0 }, "Asia/Beirut");
    expect(t.toISOString()).toBe("2018-03-24T22:00:00.000Z");

    const readLocal = partsInTimeZone(t, "Asia/Beirut");
    expect(`${readLocal.dia}/${readLocal.mes} ${readLocal.hora}h`).toBe("25/3 1h");
  });

  it("and in the Americas the result has NOT changed — the correction is for the edge, not the general case", () => {


    expect(
      instantFor({ ano: 2018, mes: 11, dia: 4, hora: 0, minuto: 30 }, "America/Sao_Paulo").toISOString(),
    ).toBe("2018-11-04T03:30:00.000Z");
    expect(
      instantFor({ ano: 2018, mes: 3, dia: 11, hora: 0, minuto: 0 }, "America/Havana").toISOString(),
    ).toBe("2018-03-11T05:00:00.000Z");
    expect(
      instantFor({ ano: 2026, mes: 9, dia: 6, hora: 0, minuto: 0 }, "America/Santiago").toISOString(),
    ).toBe("2026-09-06T04:00:00.000Z");
  });

  it("AMBIGUOUS time (the clock repeated) resolves to one of the two, without launching", () => {

    const t = instantFor({ ano: 2019, mes: 2, dia: 16, hora: 23, minuto: 30 }, "America/Sao_Paulo");
    expect(Number.isNaN(t.getTime())).toBe(false);
    expect(partsInTimeZone(t, "America/Sao_Paulo").hora).toBe(23);
  });
});

describe("dayLocalISO and dayOfLocalWeek — the ruler that matches the exception by date", () => {
  it("the local day is not the UTC day when the time zone is negative", () => {
    const instante = new Date("2026-03-11T02:00:00Z");
    expect(localDayISO(instante, "UTC")).toBe("2026-03-11");
    expect(localDayISO(instante, "America/Sao_Paulo")).toBe("2026-03-10");
  });

  it("the day of the week follows the time zone, with Sunday at 0", () => {

    expect(localDayOfWeek(new Date("2026-03-08T15:00:00Z"), "America/Sao_Paulo")).toBe(0);
    expect(localDayOfWeek(new Date("2026-03-09T15:00:00Z"), "America/Sao_Paulo")).toBe(1);

    expect(localDayOfWeek(new Date("2026-03-09T02:00:00Z"), "America/Sao_Paulo")).toBe(0);
  });
});
