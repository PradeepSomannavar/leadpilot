import { describe, expect, it } from "vitest";

import { atividadeDaTransicao, gatilhoDaTransicao } from "./laco";

describe("transition trigger", () => {
  it("being created pending or confirmed is the same trigger: booked", () => {
    expect(gatilhoDaTransicao(null, "pending")).toBe("appointment.created");
    expect(gatilhoDaTransicao(null, "confirmed")).toBe("appointment.created");
  });

  it("confirming a pending appointment emits a trigger even without a timeline entry", () => {
    expect(gatilhoDaTransicao("pending", "confirmed")).toBe("appointment.confirmed");
    expect(atividadeDaTransicao("pending", "confirmed")).toBeNull();
  });

  it("confirming an already-confirmed appointment emits nothing", () => {
    expect(gatilhoDaTransicao("confirmed", "confirmed")).toBeNull();
  });

  it("rescheduling and cancellation emit their own triggers", () => {
    expect(gatilhoDaTransicao("confirmed", "rescheduled")).toBe("appointment.rescheduled");
    expect(gatilhoDaTransicao("confirmed", "cancelled")).toBe("appointment.cancelled");
    expect(gatilhoDaTransicao("pending", "cancelled")).toBe("appointment.cancelled");
  });

  it("attendance and absence emit THEIR triggers — once each (#1612)", () => {
    expect(gatilhoDaTransicao("confirmed", "completed")).toBe("appointment.completed");
    expect(gatilhoDaTransicao("confirmed", "no_show")).toBe("appointment.no_show");
    expect(gatilhoDaTransicao("pending", "completed")).toBe("appointment.completed");
  });

  it("being created already cancelled or completed triggers nothing", () => {
    expect(gatilhoDaTransicao(null, "cancelled")).toBeNull();
    expect(gatilhoDaTransicao(null, "completed")).toBeNull();
  });
});
