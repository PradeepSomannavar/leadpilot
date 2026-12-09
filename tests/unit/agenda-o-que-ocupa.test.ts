import { describe, expect, it } from "vitest";

import {
  hasNeverReadExternalCalendar,
  ownerBusyTimes,
  FREE_STATUSES,
  BUSY_STATUSES,
  type AppointmentRow,
  type ExternalEventRow,
} from "@/lib/calendar/ocupados";
import { APPOINTMENT_STATES } from "@/lib/calendar/tipos";

const jan = (h: number) => new Date(`2026-03-09T${String(h).padStart(2, "0")}:00:00Z`);

const appointment = (status: string, h = 12): AppointmentRow => ({
  starts_at: jan(h).toISOString(),
  ends_at: jan(h + 1).toISOString(),
  status,
});

const externo = (
  transparency: string,
  status: string,
  statusOfConnection: string,
  h = 15,
): ExternalEventRow => ({
  starts_at: jan(h).toISOString(),
  ends_at: jan(h + 1).toISOString(),
  transparency,
  status,
  situacaoDaConexao: statusOfConnection,
});

describe("CRM's own scheduling", () => {
  it("confirmed and completed occupy", () => {
    const r = ownerBusyTimes([appointment("confirmed"), appointment("completed", 14)], []);
    expect(r.ocupados).toHaveLength(2);
  });

  it("PENDING occupies — otherwise two patients request the same time", () => {


    expect(ownerBusyTimes([appointment("pending")], []).ocupados).toHaveLength(1);
  });

  it("canceled DOES NOT occupy — the schedule exists again", () => {
    expect(ownerBusyTimes([appointment("cancelled")], []).ocupados).toEqual([]);
  });

  it("did not attend DOES NOT occupy future schedule", () => {
    expect(ownerBusyTimes([appointment("no_show")], []).ocupados).toEqual([]);
  });

  it("unknown status OCCUPY — failed closed action", () => {


    expect(ownerBusyTimes([appointment("um_status_que_nao_existe_ainda")], []).ocupados).toHaveLength(1);
  });
});

describe("events that came from Google", () => {
  it("opaque and confirmed occupies", () => {
    expect(ownerBusyTimes([], [externo("opaque", "confirmed", "healthy")]).ocupados).toHaveLength(1);
  });

  it("TRANSPARENT doesn't occupy — it's 'free' from Google", () => {
    expect(ownerBusyTimes([], [externo("transparent", "confirmed", "healthy")]).ocupados).toEqual([]);
  });

  it("canceled on Google does not occupy; ATTEMPT occupies", () => {
    expect(ownerBusyTimes([], [externo("opaque", "cancelled", "healthy")]).ocupados).toEqual([]);
    expect(ownerBusyTimes([], [externo("opaque", "tentative", "healthy")]).ocupados).toHaveLength(1);
  });
});

describe("the connection expired — DECISION 3.2, in the corrected version", () => {
  it("connection event EXPIRED CONTINUES occupying", () => {
    for (const statusLocal of ["token_expired", "scope_missing", "rate_limited", "error"]) {
      const r = ownerBusyTimes([], [externo("opaque", "confirmed", statusLocal)]);
      expect({ situacao: statusLocal, ocupa: r.ocupados.length }).toEqual({ situacao: statusLocal, ocupa: 1 });
    }
  });

  it("DISCONNECTED does not occupy — it is the only state a PERSON chooses", () => {
    const r = ownerBusyTimes([], [externo("opaque", "confirmed", "disconnected")]);
    expect(r.ocupados).toEqual([]);
  });

  it("and the lag is RETURNED, not swallowed", () => {


    const r = ownerBusyTimes([], [externo("opaque", "confirmed", "token_expired")]);
    expect(r.fontesDefasadas).toEqual(["token_expired"]);
  });

  it("healthy connection does not generate lag warning", () => {
    const r = ownerBusyTimes([], [externo("opaque", "confirmed", "healthy")]);
    expect(r.fontesDefasadas).toEqual([]);
  });

  it("the same situation in two events appears ONCE in the warning", () => {
    const r = ownerBusyTimes(
      [],
      [externo("opaque", "confirmed", "token_expired", 15), externo("opaque", "confirmed", "token_expired", 17)],
    );
    expect(r.ocupados).toHaveLength(2);
    expect(r.fontesDefasadas).toEqual(["token_expired"]);
  });
});

describe("what the bank can return and cannot take down the route", () => {
  it("inverted or empty interval is discarded, it does not become negative occupied", () => {
    const r = ownerBusyTimes(
      [{ starts_at: jan(14).toISOString(), ends_at: jan(12).toISOString(), status: "confirmed" }],
      [],
    );
    expect(r.ocupados).toEqual([]);
  });

  it("illegible date is discarded instead of turning Invalid Date in the engine", () => {
    const r = ownerBusyTimes([{ starts_at: "nao-e-data", ends_at: "tambem-nao", status: "confirmed" }], []);
    expect(r.ocupados).toEqual([]);
  });
});

describe("every vocabulary situation is classified", () => {
  it("the classification is EXACTLY this — new status has to go through here", () => {
    expect([...FREE_STATUSES]).toEqual(["cancelled", "no_show"]);
    expect([...BUSY_STATUSES]).toEqual(["pending", "confirmed", "completed"]);
    expect([...BUSY_STATUSES, ...FREE_STATUSES].sort()).toEqual(
      [...APPOINTMENT_STATES].sort(),
    );
  });

  it("and the SAFE outcome is the standard: those who occupy are the majority", () => {
    expect(BUSY_STATUSES.length).toBeGreaterThan(FREE_STATUSES.length);
  });
});

describe("Is the external agenda credible now?", () => {
  it("no connection at all is NOT alert — there is nothing out there", () => {
    expect(hasNeverReadExternalCalendar([])).toBe(false);
  });

  it("connection that has ALREADY synchronized is not alert", () => {
    expect(
      hasNeverReadExternalCalendar([{ status: "healthy", last_sync_at: "2026-08-26T10:00:00Z" }]),
    ).toBe(false);
  });

  it("connection that NEVER synchronized is alert — there is an appointment there that didn't come", () => {
    expect(hasNeverReadExternalCalendar([{ status: "healthy", last_sync_at: null }])).toBe(true);
  });

  it("one synchronized among several is enough not to alert", () => {
    expect(
      hasNeverReadExternalCalendar([
        { status: "healthy", last_sync_at: null },
        { status: "healthy", last_sync_at: "2026-08-26T10:00:00Z" },
      ]),
    ).toBe(false);
  });

  it("DISCONNECTED connection does not count — whoever disconnected knows they disconnected", () => {


    expect(hasNeverReadExternalCalendar([{ status: "disconnected", last_sync_at: null }])).toBe(false);
  });
});
