import { describe, expect, it } from "vitest";

import {
  transitionActivity,
  actorForTimeline,
  needsGooglePush,
} from "@/lib/calendar/loop";

describe("which activity each transition emits", () => {
  it("confirmed birth is 'marked'", () => {
    expect(transitionActivity(null, "confirmed")).toBe("appointment_scheduled");
  });

  it("born pending is ALSO 'marked' — whoever reads the timeline wants to know that it was marked", () => {
    expect(transitionActivity(null, "pending")).toBe("appointment_scheduled");
  });

  it("changing time is 'rescheduled', not a new 'scheduled'", () => {


    expect(transitionActivity("confirmed", "rescheduled")).toBe("appointment_rescheduled");
  });

  it("canceling, attending and missing each have their own", () => {
    expect(transitionActivity("confirmed", "cancelled")).toBe("appointment_cancelled");
    expect(transitionActivity("confirmed", "completed")).toBe("appointment_completed");
    expect(transitionActivity("confirmed", "no_show")).toBe("appointment_no_show");
  });

  it("transition that changes nothing does NOT emit activity", () => {


    expect(transitionActivity("confirmed", "confirmed")).toBeNull();
    expect(transitionActivity("pending", "pending")).toBeNull();
  });

  it("confirming a pending item is not rescheduling or rescheduling", () => {

    expect(transitionActivity("pending", "confirmed")).toBeNull();
  });
});

describe("when Google needs to know", () => {
  it("born, reschedule and cancel push", () => {
    expect(needsGooglePush(null, "confirmed")).toBe(true);
    expect(needsGooglePush("confirmed", "rescheduled")).toBe(true);
    expect(needsGooglePush("confirmed", "cancelled")).toBe(true);
  });

  it("attended and absent DO NOT push - they are our fact, not the calendar", () => {
    expect(needsGooglePush("confirmed", "completed")).toBe(false);
    expect(needsGooglePush("confirmed", "no_show")).toBe(false);
  });

  it("what doesn't change anything doesn't push", () => {
    expect(needsGooglePush("confirmed", "confirmed")).toBe(false);
  });
});

describe("the author translated to the timeline", () => {
  it("the three on both sides pass intact", () => {
    expect(actorForTimeline("user")).toBe("user");
    expect(actorForTimeline("ai")).toBe("ai");
    expect(actorForTimeline("contact")).toBe("contact");
  });

  it("SYNC becomes system — and it’s for meaning, not convenience", () => {
    expect(actorForTimeline("sync")).toBe("system");
  });

  it("unknown value also becomes system, never explodes at runtime", () => {


    expect(actorForTimeline("um_autor_que_nao_existe")).toBe("system");
  });

  it("NO output is outside the bank CHECK", () => {
    const ofCheck = ["user", "ai", "system", "rule", "contact"];
    for (const entry of ["user", "ai", "system", "contact", "sync", "inventado"]) {
      expect(ofCheck).toContain(actorForTimeline(entry));
    }
  });
});
