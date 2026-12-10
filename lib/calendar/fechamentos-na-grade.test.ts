import { describe, expect, it } from "vitest";

import { exceptionsTimeZone, exceptionInstants } from "./fechamentos-na-grade";
import { availableSlots, type DateException } from "./available-slots";

const SP = "America/Sao_Paulo";
const TOKYO = "Asia/Tokyo";

describe("exception instants", () => {
  it("converts the range in the rule's timezone", () => {
    expect(exceptionInstants({ exception_date: "2026-11-03", start_minute: 840, end_minute: 930 }, SP)).toEqual({
      comeca: "2026-11-03T17:00:00.000Z",
      termina: "2026-11-03T18:30:00.000Z",
    });
  });

  it("an entire day ends at NEXT midnight, not 23:59", () => {
    expect(exceptionInstants({ exception_date: "2026-11-03", start_minute: 0, end_minute: 1440 }, SP)).toEqual({
      comeca: "2026-11-03T03:00:00.000Z",
      termina: "2026-11-04T03:00:00.000Z",
    });
  });

  it("the same wall-clock minute in another timezone is a different instant", () => {
    expect(
      exceptionInstants({ exception_date: "2026-11-03", start_minute: 0, end_minute: 1440 }, TOKYO),
    ).toEqual({ comeca: "2026-11-02T15:00:00.000Z", termina: "2026-11-03T15:00:00.000Z" });
  });
});

describe("exception timezone — where the ENGINE reads exceptions", () => {
  it("uses the person's working-hours timezone when readable", () => {
    expect(exceptionsTimeZone({ timezone: TOKYO, windows: [] }, SP)).toBe(TOKYO);
  });

  it("without working hours (missing row) or with unreadable hours, falls back to the organization", () => {
    expect(exceptionsTimeZone(undefined, "America/Manaus")).toBe("America/Manaus");
    expect(exceptionsTimeZone(null, "America/Manaus")).toBe("America/Manaus");
    expect(exceptionsTimeZone({ timezone: "Fuso/Inexistente", windows: [] }, "America/Manaus")).toBe(
      "America/Manaus",
    );
  });
});

describe("the pair: the grid range is the gap the engine opens", () => {
  it("closing 14:00–15:00 in Tokyo working hours removes exactly those instants from availability", () => {
    const row = { exception_date: "2026-11-03", start_minute: 14 * 60, end_minute: 15 * 60 };
    const timezone = exceptionsTimeZone({ timezone: TOKYO, windows: [{ dow: 2, start: "09:00", end: "18:00" }] }, SP);
    const range = exceptionInstants(row, timezone);

    const exceptions: DateException[] = [
      { data: row.exception_date, indisponivel: true, inicioMinuto: row.start_minute, fimMinuto: row.end_minute },
    ];
    const slots = availableSlots({
      jornada: { timezone: TOKYO, windows: [{ dow: 2, start: "09:00", end: "18:00" }] },
      excecoes: exceptions,
      ocupados: [],
      tipo: { duracaoMin: 60, bufferAntesMin: 0, bufferDepoisMin: 0, avisoMinimoMin: 0, intervaloMin: 60, janelaDias: 400 },
      de: new Date("2026-11-03T00:00:00Z"),
      ate: new Date("2026-11-03T23:59:59Z"),
      agora: new Date("2026-10-01T00:00:00Z"),
    });

    const starts = slots.map((s) => new Date(s.inicio).toISOString());
    expect(starts).toContain("2026-11-03T04:00:00.000Z");
    expect(starts).toContain("2026-11-03T06:00:00.000Z");
    expect(starts).not.toContain(range.comeca);
    expect(range).toEqual({ comeca: "2026-11-03T05:00:00.000Z", termina: "2026-11-03T06:00:00.000Z" });
  });
});
