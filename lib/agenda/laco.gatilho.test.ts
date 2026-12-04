import { describe, expect, it } from "vitest";

import { transitionActivity, transitionTrigger } from "./laco";

describe("transition trigger", () => {
  it("being created pending or confirmed is the same trigger: booked", () => {
    expect(transitionTrigger(null, "pending")).toBe("appointment.created");
    expect(transitionTrigger(null, "confirmed")).toBe("appointment.created");
  });

  it("confirming a pending appointment emits a trigger even without a timeline entry", () => {
    expect(transitionTrigger("pending", "confirmed")).toBe("appointment.confirmed");
    expect(transitionActivity("pending", "confirmed")).toBeNull();
  });

  it("confirming an already-confirmed appointment emits nothing", () => {
    expect(transitionTrigger("confirmed", "confirmed")).toBeNull();
  });

  it("rescheduling and cancellation emit their own triggers", () => {
    expect(transitionTrigger("confirmed", "rescheduled")).toBe("appointment.rescheduled");
    expect(transitionTrigger("confirmed", "cancelled")).toBe("appointment.cancelled");
    expect(transitionTrigger("pending", "cancelled")).toBe("appointment.cancelled");
  });

  it("attendance and absence emit THEIR triggers — once each (#1612)", () => {
    expect(transitionTrigger("confirmed", "completed")).toBe("appointment.completed");
    expect(transitionTrigger("confirmed", "no_show")).toBe("appointment.no_show");
    expect(transitionTrigger("pending", "completed")).toBe("appointment.completed");
  });

  it("being created already cancelled or completed triggers nothing", () => {
    expect(transitionTrigger(null, "cancelled")).toBeNull();
    expect(transitionTrigger(null, "completed")).toBeNull();
  });
});
