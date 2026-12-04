import { describe, expect, it } from "vitest";

import {
  ESPERA_PELO_LINK_ATE_MIN,
  degrauDoDonoAgora,
  esperaPeloLink,
  linkDaReuniao,
  type LembreteJaReivindicado,
} from "./degraus-do-lembrete";

const H = 60 * 60_000;
const STARTS = new Date("2026-11-10T17:00:00.000Z");
const BOOKED = new Date("2026-11-06T13:00:00.000Z");
const STEPS = [1440, 60];

function step(now: Date, already: LembreteJaReivindicado[] = [], starts = STARTS, bookedAt: Date | null = BOOKED) {
  return degrauDoDonoAgora({ agora: now, comeca: starts, degraus: STEPS, marcadoEm: bookedAt, jaReivindicados: already });
}

describe("meeting link", () => {
  it("ready Meet with https returns the link", () => {
    expect(
      linkDaReuniao({ location_kind: "google_meet", meeting_state: "ready", meeting_url: "https://meet.google.com/abc-defg-hij" }),
    ).toEqual({ estado: "pronto", url: "https://meet.google.com/abc-defg-hij" });
  });

  it("pending Meet does NOT promise a URL even when the column contains one", () => {
    expect(
      linkDaReuniao({ location_kind: "google_meet", meeting_state: "pending", meeting_url: "https://meet.google.com/x" }),
    ).toEqual({ estado: "pendente", url: null });
  });

  it("failed or cancelled Meet stays unavailable", () => {
    expect(linkDaReuniao({ location_kind: "google_meet", meeting_state: "failed", meeting_url: null }).estado).toBe("indisponivel");
    expect(linkDaReuniao({ location_kind: "google_meet", meeting_state: "cancelled", meeting_url: null }).estado).toBe(
      "indisponivel",
    );
  });

  it("in-person has no link; video_link with https is the link itself", () => {
    expect(linkDaReuniao({ location_kind: "in_person", meeting_state: "not_requested", meeting_url: null })).toEqual({
      estado: "nao_e_meet",
      url: null,
    });
    expect(linkDaReuniao({ location_kind: "video_link", meeting_url: "https://zoom.us/j/1" })).toEqual({
      estado: "pronto",
      url: "https://zoom.us/j/1",
    });
  });

  it("a non-https URL does not become a link (no javascript: or raw http in messages)", () => {
    expect(linkDaReuniao({ location_kind: "google_meet", meeting_state: "ready", meeting_url: "javascript:alert(1)" }).url).toBeNull();
  });
});

describe("wait for the link", () => {
  const pending = { estado: "pendente" as const, url: null };
  it("waits while the start is farther away than the limit", () => {
    expect(esperaPeloLink(pending, STARTS, new Date(STARTS.getTime() - H))).toBe(true);
  });
  it(`a ${ESPERA_PELO_LINK_ATE_MIN} min do início sai mesmo sem link`, () => {
    expect(esperaPeloLink(pending, STARTS, new Date(STARTS.getTime() - ESPERA_PELO_LINK_ATE_MIN * 60_000))).toBe(false);
  });
  it("a ready link or in-person appointment never waits", () => {
    expect(esperaPeloLink({ estado: "pronto", url: "https://meet.google.com/a" }, STARTS, BOOKED)).toBe(false);
    expect(esperaPeloLink({ estado: "nao_e_meet", url: null }, STARTS, BOOKED)).toBe(false);
  });
});

describe("owner reminder step due now", () => {
  it("too early: no step", () => {
    expect(step(new Date(STARTS.getTime() - 25 * H))).toBeNull();
  });

  it("24 h before sends the day reminder; 1 h before sends the hour reminder", () => {
    expect(step(new Date(STARTS.getTime() - 24 * H))).toBe(1440);
    expect(step(new Date(STARTS.getTime() - H))).toBe(60);
  });

  it("both overdue together (stopped cron) send as ONE: the closest to the start", () => {
    expect(step(new Date(STARTS.getTime() - 30 * 60_000))).toBe(60);
  });

  it("nothing sends after the start", () => {
    expect(step(new Date(STARTS.getTime() + 60_000))).toBeNull();
  });

  it("booked 3 h before: the previous-day step was due before booking and does not send; the 1 h step sends", () => {
    const booked = new Date(STARTS.getTime() - 3 * H);
    expect(step(new Date(STARTS.getTime() - 2 * H), [], STARTS, booked)).toBeNull();
    expect(step(new Date(STARTS.getTime() - H), [], STARTS, booked)).toBe(60);
  });

  it("after the previous-day reminder sends, the 1 h reminder still sends", () => {
    const already = [{ degrau: 1440, inicio: STARTS.toISOString(), status: "enviado", enviadoEm: new Date(STARTS.getTime() - 24 * H).toISOString() }];
    expect(step(new Date(STARTS.getTime() - H), already)).toBe(60);
  });

  it("rescheduling 30 min forward after the previous-day reminder does NOT send another immediately (burst prevention)", () => {
    const sentAt = new Date(STARTS.getTime() - 24 * H);
    const already = [{ degrau: 1440, inicio: STARTS.toISOString(), status: "enviado", enviadoEm: sentAt.toISOString() }];
    const newValue = new Date(STARTS.getTime() + 30 * 60_000);
    expect(step(new Date(sentAt.getTime() + 31 * 60_000), already, newValue, sentAt)).toBeNull();
  });

  it("rescheduling to another day gives the new date its own previous-day reminder", () => {
    const sentAt = new Date(STARTS.getTime() - 24 * H);
    const already = [{ degrau: 1440, inicio: STARTS.toISOString(), status: "enviado", enviadoEm: sentAt.toISOString() }];
    const newValue = new Date(STARTS.getTime() + 48 * H);
    const rescheduledAt = new Date(STARTS.getTime() - 20 * H);
    expect(step(new Date(newValue.getTime() - 24 * H), already, newValue, rescheduledAt)).toBe(1440);
  });

  it("ignores invalid type steps (zero, negative, duplicate)", () => {
    expect(
      degrauDoDonoAgora({
        agora: new Date(STARTS.getTime() - H),
        comeca: STARTS,
        degraus: [0, -5, 60, 60],
        marcadoEm: BOOKED,
        jaReivindicados: [],
      }),
    ).toBe(60);
  });
});
