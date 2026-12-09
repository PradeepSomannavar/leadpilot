// @vitest-environment node
import { describe, expect, it } from "vitest";

import { appointmentText } from "@/lib/calendar/texto-do-compromisso";
import { meetingDeliveryBody } from "@/lib/agent-engine/agent/meet-delivery";

const IN = "2026-09-24T14:30:00.000Z";

describe("the text of the commitment", () => {
  it("⛔ NO link doesn’t mean a link — and that’s what allows you to send a face-to-face", () => {
    const text = appointmentText({ startsAt: IN, timeZone: "America/Sao_Paulo", url: null, idioma: "en" });
    expect(text).not.toMatch(/link/i);
    expect(text).not.toMatch(/meet/i);
    expect(text).toMatch(/Appointment/i);
    expect(text).toContain("America/Sao_Paulo");
  });

  it("⛔ CONTROL: WITH link, the link keeps leaving", () => {

    const url = "https://meet.google.com/abc-defg-hij";
    const text = appointmentText({ startsAt: IN, timeZone: "UTC", url, idioma: "en" });
    expect(text).toContain(url);
    expect(text).toMatch(/Meeting/i);
  });

  it("Formats in the COMMITMENT zone, not the server's", () => {
    const sp = appointmentText({ startsAt: IN, timeZone: "America/Sao_Paulo", url: null, idioma: "en" });
    const lisbon = appointmentText({ startsAt: IN, timeZone: "Europe/Lisbon", url: null, idioma: "en" });
    expect(sp).not.toBe(lisbon);
  });


  it("⛔ RESCHEDULED says it has changed, instead of repeating the same phrase with another date", () => {
    const text = appointmentText({
      motivo: "remarcado",
      startsAt: IN,
      timeZone: "UTC",
      url: "https://meet.google.com/abc-defg-hij",
      idioma: "en",
    });
    expect(text).toMatch(/Your meeting time has changed\./i);
    expect(text).not.toMatch(/está marcada para/i);
  });

  it("⛔ rebooking WITHOUT a link also says that it has changed, and continues without mentioning a link", () => {
    const text = appointmentText({
      motivo: "remarcado",
      startsAt: IN,
      timeZone: "UTC",
      url: null,
      idioma: "en",
    });
    expect(text).toMatch(/Your appointment time has changed\./i);
    expect(text).not.toMatch(/link/i);
  });

  it("⛔ CONTROL: for no stated reason, it is the usual text", () => {


    const text = appointmentText({ startsAt: IN, timeZone: "UTC", url: null, idioma: "en" });
    expect(text).not.toMatch(/mudou/i);
    expect(text).toMatch(/Your appointment is scheduled for/i);
  });

  it("⛔ there is ONE rule: `meetingDeliveryBody` delegates instead of repeating the template", () => {

    const url = "https://meet.google.com/abc-defg-hij";
    expect(meetingDeliveryBody(IN, "UTC", url, "en")).toBe(
      appointmentText({ startsAt: IN, timeZone: "UTC", url, idioma: "en" }),
    );
  });
});
