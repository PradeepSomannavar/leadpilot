import { describe, expect, it } from "vitest";

import { readWorkingHoursFromDb, CUSTOMER_REJECTION_MESSAGE } from "@/lib/calendar/working-hours";

describe("what the bank actually returns", () => {
  it("`{}` — the DEFAULT of the column — becomes a valid journey without a published time", () => {
    const r = readWorkingHoursFromDb({});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jornada.windows).toEqual([]);
    expect(r.publicouHorarios).toBe(false);
  });

  it("`windows` absent does not explode, and the spindle does NOT come from the machine", () => {
    const r = readWorkingHoursFromDb({ timezone: "America/Manaus" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jornada.timezone).toBe("America/Manaus");
    expect(r.jornada.windows).toEqual([]);
  });

  it("TIMEZONE MISSING falls in the declared pattern, and never in the process zone", () => {
    const r = readWorkingHoursFromDb({ windows: [{ dow: 1, start: "09:00", end: "18:00" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jornada.timezone).toBe("America/Sao_Paulo");
    expect(r.jornada.timezone).not.toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone === "America/Sao_Paulo"
        ? "__nunca__"
        : Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });

  it("publishedHorarios distinguishes 'I didn't publish' from 'I don't have a vacancy'", () => {
    const empty = readWorkingHoursFromDb({});
    expect(empty.ok && empty.publicouHorarios).toBe(false);
    const full = readWorkingHoursFromDb({ windows: [{ dow: 1, start: "09:00", end: "18:00" }] });
    expect(full.ok && full.publicouHorarios).toBe(true);
  });
});

describe("what the bank can return and CANNOT pass", () => {
  it("`windows: null` is refused, and with a legible reason", () => {

    const r = readWorkingHoursFromDb({ timezone: "UTC", windows: null });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivoParaOperador).toMatch(/array/i);
  });

  it("zone with accent is rejected — the error that already caused this database a bug", () => {
    const r = readWorkingHoursFromDb({ timezone: "America/Asunción", windows: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivoParaOperador).toMatch(/invalid time zone \(e\.g\.:/i);
  });

  it("inverted window is refused", () => {
    const r = readWorkingHoursFromDb({ timezone: "UTC", windows: [{ dow: 1, start: "18:00", end: "09:00" }] });
    expect(r.ok).toBe(false);
  });

  it("refusal NEVER becomes a silent empty list — the reason always follows", () => {
    for (const bad of [{ windows: null }, { timezone: "X/Y", windows: [] }, { timezone: "UTC", windows: [{ dow: 9, start: "09:00", end: "10:00" }] }]) {
      const r = readWorkingHoursFromDb(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.motivoParaOperador.length).toBeGreaterThan(0);
    }
  });

  it("null and undefined — the line that doesn't exist — are rejected without exploding", () => {
    expect(readWorkingHoursFromDb(null).ok).toBe(false);
    expect(readWorkingHoursFromDb(undefined).ok).toBe(false);
  });

  it("missing line tells WHERE to configure, and doesn't leak Zod jargon", () => {
    for (const withoutRow of [readWorkingHoursFromDb(null), readWorkingHoursFromDb(undefined)]) {
      expect(withoutRow.ok).toBe(false);
      if (withoutRow.ok) continue;
      expect(withoutRow.motivoParaOperador).toMatch(/Team/i);
      expect(withoutRow.motivoParaOperador).toContain("Team → Service");
      expect(withoutRow.motivoParaOperador).not.toMatch(/expected|received|\bundefined\b/i);
    }
  });

  it("'has not yet configured' and 'configured incorrectly' cannot become the same sentence", () => {
    const withoutRow = readWorkingHoursFromDb(undefined);
    const corrompida = readWorkingHoursFromDb({ windows: null });
    expect(withoutRow.ok).toBe(false);
    expect(corrompida.ok).toBe(false);
    if (withoutRow.ok || corrompida.ok) return;
    expect(withoutRow.motivoParaOperador).not.toBe(corrompida.motivoParaOperador);
    expect(withoutRow.motivoParaOperador).not.toMatch(/is misconfigured:/i);
    expect(corrompida.motivoParaOperador).toMatch(/is misconfigured:/i);
  });
});

describe("the error has two audiences, and they cannot receive the same sentence", () => {
  it("the operator receives the field; the end customer, not", () => {
    const r = readWorkingHoursFromDb({ timezone: "America/Asunción", windows: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;

    expect(r.motivoParaOperador).toMatch(/timezone/);

    expect(r.motivoParaCliente).not.toMatch(/timezone|windows|zod|schema/i);
    expect(r.motivoParaCliente.length).toBeGreaterThan(0);
  });

  it("NO reason for client to leak field name, no refusal", () => {

    for (const bad of [
      { windows: null },
      { timezone: "X/Y", windows: [] },
      { timezone: "UTC", windows: [{ dow: 9, start: "09:00", end: "10:00" }] },
      null,
      "nem objeto é",
    ]) {
      const r = readWorkingHoursFromDb(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.motivoParaCliente).not.toMatch(
          /\btimezone\b|\bwindows\b|\bdow\b|\bstart_minute\b|\bexpected\b|\breceived\b|`/i,
        );
      }
    }
  });
});

describe("fusoSupposed — the distinction that parse erases", () => {
  it("those who NEVER configured it and those who CHOSE São Paulo are indistinguishable AFTER parse", () => {


    const never = readWorkingHoursFromDb({});
    const chose = readWorkingHoursFromDb({ timezone: "America/Sao_Paulo" });
    expect(never.ok && chose.ok).toBe(true);
    if (!never.ok || !chose.ok) return;
    expect(never.jornada).toEqual(chose.jornada);

    expect(never.fusoSuposto).toBe(true);
    expect(chose.fusoSuposto).toBe(false);
  });

  it("spindle in WHITE is rejected, and does not become 'assumed' — measured, not assumed by me", () => {
    const r = readWorkingHoursFromDb({ timezone: "   ", windows: [] });
    expect(r.ok).toBe(false);
  });

  it("the ABSENT key is the real case of the assumption", () => {
    const r = readWorkingHoursFromDb({ windows: [{ dow: 1, start: "09:00", end: "18:00" }] });
    expect(r.ok && r.fusoSuposto).toBe(true);
  });

  it("whoever chose ANOTHER time zone is obviously not an assumption", () => {
    const r = readWorkingHoursFromDb({ timezone: "America/Manaus", windows: [] });
    expect(r.ok && r.fusoSuposto).toBe(false);
  });
});

describe("refusal tells the client what to DO, not just what cannot be done", () => {
  it("prohibits the three bad outcomes that an informational-only refusal would leave at hand", () => {
    expect(CUSTOMER_REJECTION_MESSAGE).toMatch(/Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time\./i);
    expect(CUSTOMER_REJECTION_MESSAGE).toMatch(/Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time\./i);
    expect(CUSTOMER_REJECTION_MESSAGE).toContain("someone from the team will confirm the time");
  });

  it("is the SAME sentence that the reading returns — one source, not one copy per consumer", () => {
    const r = readWorkingHoursFromDb({ windows: null });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivoParaCliente).toBe(CUSTOMER_REJECTION_MESSAGE);
  });

  it("and still without leaking field name", () => {
    expect(CUSTOMER_REJECTION_MESSAGE).not.toMatch(/\btimezone\b|\bwindows\b|`/i);
  });
});
