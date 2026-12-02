import { describe, expect, it } from "vitest";

import { instanteDaParede, primeiroInstanteDoDia } from "@/lib/agenda/google/tempo";


function notNulo(i: Date | null): Date {
  if (i === null) throw new Error("esperava um instante, veio nulo");
  return i;
}


function paredeIn(instante: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(instante)
    .replace(",", "");
}

describe("instanteDaParede", () => {
  it("converts any wall time, not just midnight", () => {
    expect(
      instanteDaParede({ ano: 2026, mes: 9, dia: 2, hora: 14, minuto: 0 }, "America/Sao_Paulo")?.toISOString(),
    ).toBe("2026-09-02T17:00:00.000Z");
    expect(
      instanteDaParede({ ano: 2026, mes: 9, dia: 2, hora: 9, minuto: 30 }, "America/Manaus")?.toISOString(),
    ).toBe("2026-09-02T13:30:00.000Z");
  });

  it("at the time that did NOT exist, returns the first instant after the jump", () => {


    const i = instanteDaParede({ ano: 2018, mes: 11, dia: 4, hora: 0, minuto: 30 }, "America/Sao_Paulo");
    expect(i?.toISOString()).toBe("2018-11-04T03:30:00.000Z");
    expect(paredeIn(notNulo(i), "America/Sao_Paulo")).toBe("2018-11-04 01:30");
  });

  it("when it happens TWICE, it gives back the first one — and now this is measured", () => {
    expect(
      instanteDaParede({ ano: 2026, mes: 11, dia: 1, hora: 1, minuto: 30 }, "America/New_York")?.toISOString(),
    ).toBe("2026-11-01T05:30:00.000Z");


    expect(
      instanteDaParede({ ano: 2026, mes: 10, dia: 25, hora: 0, minuto: 30 }, "Europe/Lisbon")?.toISOString(),
    ).toBe("2026-10-24T23:30:00.000Z");
  });

  it("at a time that does NOT exist outside the Americas, the day remains right", () => {
    const i = instanteDaParede({ ano: 2026, mes: 3, dia: 29, hora: 0, minuto: 0 }, "Asia/Beirut");
    expect(i?.toISOString()).toBe("2026-03-28T22:00:00.000Z");
    expect(paredeIn(notNulo(i), "Asia/Beirut")).toBe("2026-03-29 01:00");
  });

  it("refuses impossible time and unknown time zone, instead of guessing", () => {
    expect(instanteDaParede({ ano: 2026, mes: 2, dia: 31 }, "UTC")).toBeNull();
    expect(instanteDaParede({ ano: 2026, mes: 9, dia: 2, hora: 25 }, "UTC")).toBeNull();
    expect(instanteDaParede({ ano: 2026, mes: 9, dia: 2 }, "Marte/Olympus")).toBeNull();
  });
});

describe("primeiroInstanteDoDia", () => {
  it("converts by calendar zone, not by UTC", () => {
    const i = primeiroInstanteDoDia("2026-09-02", "America/Sao_Paulo");
    expect(i?.toISOString()).toBe("2026-09-02T03:00:00.000Z");
  });

  it("the day remains the day — that's what naive reading misses", () => {


    const i = primeiroInstanteDoDia("2026-09-02", "America/Sao_Paulo");
    expect(paredeIn(notNulo(i), "America/Sao_Paulo")).toBe("2026-09-02 00:00");
    expect(new Date("2026-09-02").toISOString()).toBe("2026-09-02T00:00:00.000Z");
    expect(i?.toISOString()).not.toBe(new Date("2026-09-02").toISOString());
  });

  it("respects the daylight saving time of the zone, and not a fixed offset", () => {

    expect(primeiroInstanteDoDia("2018-01-10", "America/Sao_Paulo")?.toISOString()).toBe(
      "2018-01-10T02:00:00.000Z",
    );
    expect(primeiroInstanteDoDia("2018-09-02", "America/Sao_Paulo")?.toISOString()).toBe(
      "2018-09-02T03:00:00.000Z",
    );
  });

  it("on the day midnight did NOT exist, returns the first instant that existed", () => {


    const i = primeiroInstanteDoDia("2018-11-04", "America/Sao_Paulo");
    expect(i?.toISOString()).toBe("2018-11-04T03:00:00.000Z");

    expect(paredeIn(notNulo(i), "America/Sao_Paulo")).toBe("2018-11-04 01:00");
  });

  it("serves spindle with fractional displacement", () => {
    expect(primeiroInstanteDoDia("2026-09-02", "Asia/Kolkata")?.toISOString()).toBe(
      "2026-09-01T18:30:00.000Z",
    );
  });

  it("UTC is the trivial case, and remains trivial", () => {
    expect(primeiroInstanteDoDia("2026-09-02", "UTC")?.toISOString()).toBe("2026-09-02T00:00:00.000Z");
  });

  it("refusal instead of guessing: malformed date, day that does not exist and unknown time zone", () => {
    expect(primeiroInstanteDoDia("02/09/2026", "UTC")).toBeNull();
    expect(primeiroInstanteDoDia("2026-9-2", "UTC")).toBeNull();
    expect(primeiroInstanteDoDia("", "UTC")).toBeNull();


    expect(primeiroInstanteDoDia("2026-02-31", "UTC")).toBeNull();

    expect(primeiroInstanteDoDia("2026-09-02", "America/Asunción")).toBeNull();
    expect(primeiroInstanteDoDia("2026-09-02", "Marte/Olympus")).toBeNull();
  });
});
