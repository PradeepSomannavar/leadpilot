import { describe, expect, it } from "vitest";

import { dayAndMonth, noticeText } from "./notices";

const AT_0230_UTC = new Date("2026-10-06T02:30:00Z");
const SP = "America/Sao_Paulo";

describe("Day and month", () => {
  it("⭐ Date uses the company timezone: 02:30 UTC on 06/10 is 05/10 in São Paulo", () => {
    expect(dayAndMonth(AT_0230_UTC, "en", SP)).toBe("05/10");
    expect(dayAndMonth(AT_0230_UTC, "en", "UTC")).toBe("06/10");
  });

  it("An invalid or missing company timezone falls back to São Paulo", () => {
    expect(dayAndMonth(AT_0230_UTC, "en", "Marte/Olimpo")).toBe("05/10");
    expect(dayAndMonth(AT_0230_UTC, "en", null)).toBe("05/10");
  });
});

describe("Notice text", () => {
  const base = { data: AT_0230_UTC, idioma: "en" as const, fuso: SP };

  it.each([
    ["trial_acabando", "teste", "info", "Your free trial ends on 05/10"],
    ["venceu", "atraso", "warn", "We haven't detected the payment for 05/10"],
    ["venceu", "teste", "warn", "Your free trial ended on 05/10"],
    ["suspende_em_breve", "atraso", "critical", "Your account will be suspended on 05/10"],
    ["suspende_em_breve", "teste", "critical", "Your account will be suspended on 05/10"],
    ["suspensa", "atraso", "critical", "Account suspended for non-payment"],
    ["suspensa", "teste", "critical", "Account suspended: the free trial ended"],
    ["liberada", "atraso", "info", "Your account has been released"],
  ] as const)("%s (%s) → %s: %s", (subject, source, severity, title) => {
    const text = noticeText(subject, { ...base, origem: source });
    expect(text.titulo).toBe(title);
    expect(text.severidade).toBe(severity);
    expect(text.corpo.length).toBeGreaterThan(20);
  });

  it("Canceled customers read that they must subscribe again, not that payment failed", () => {
    expect(noticeText("suspende_em_breve", { ...base, origem: "cancelamento" }).corpo).toBe(
      "You canceled the subscription. Subscribe again in Plan and billing to keep using it.",
    );
  });

  it("⭐ Expired unpaid trial says free trial + subscribe; overdue payment says payment + pay (#2753)", () => {
    const ofTrial = noticeText("suspende_em_breve", { ...base, origem: "teste" }).corpo;
    const ofDelay = noticeText("suspende_em_breve", { ...base, origem: "atraso" }).corpo;
    expect(ofTrial).toContain("free trial");
    expect(ofTrial).toContain("Subscribe in Plan and billing before the suspension date to keep the account active.");
    expect(ofTrial).not.toContain("Pay through the link to avoid it.");
    expect(ofDelay).toContain("Pay through the link to avoid it.");
    expect(ofDelay).not.toContain("free trial");

    expect(noticeText("suspensa", { ...base, origem: "teste" }).corpo).toContain("Subscribe in Plan and billing to reactivate");
    expect(noticeText("suspensa", { ...base, origem: "atraso" }).corpo).toContain("as soon as the payment is confirmed");
  });

});
