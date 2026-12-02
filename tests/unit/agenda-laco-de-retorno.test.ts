import { describe, expect, it } from "vitest";

import {
  atividadeDaTransicao,
  autorParaTimeline,
  precisaEmpurrarAoGoogle,
} from "@/lib/agenda/laco";

describe("which activity each transition emits", () => {
  it("confirmed birth is 'marked'", () => {
    expect(atividadeDaTransicao(null, "confirmed")).toBe("appointment_scheduled");
  });

  it("born pending is ALSO 'marked' — whoever reads the timeline wants to know that it was marked", () => {
    expect(atividadeDaTransicao(null, "pending")).toBe("appointment_scheduled");
  });

  it("changing time is 'rescheduled', not a new 'scheduled'", () => {


    expect(atividadeDaTransicao("confirmed", "rescheduled")).toBe("appointment_rescheduled");
  });

  it("canceling, attending and missing each have their own", () => {
    expect(atividadeDaTransicao("confirmed", "cancelled")).toBe("appointment_cancelled");
    expect(atividadeDaTransicao("confirmed", "completed")).toBe("appointment_completed");
    expect(atividadeDaTransicao("confirmed", "no_show")).toBe("appointment_no_show");
  });

  it("transition that changes nothing does NOT emit activity", () => {


    expect(atividadeDaTransicao("confirmed", "confirmed")).toBeNull();
    expect(atividadeDaTransicao("pending", "pending")).toBeNull();
  });

  it("confirming a pending item is not rescheduling or rescheduling", () => {

    expect(atividadeDaTransicao("pending", "confirmed")).toBeNull();
  });
});

describe("when Google needs to know", () => {
  it("born, reschedule and cancel push", () => {
    expect(precisaEmpurrarAoGoogle(null, "confirmed")).toBe(true);
    expect(precisaEmpurrarAoGoogle("confirmed", "rescheduled")).toBe(true);
    expect(precisaEmpurrarAoGoogle("confirmed", "cancelled")).toBe(true);
  });

  it("attended and absent DO NOT push - they are our fact, not the calendar", () => {
    expect(precisaEmpurrarAoGoogle("confirmed", "completed")).toBe(false);
    expect(precisaEmpurrarAoGoogle("confirmed", "no_show")).toBe(false);
  });

  it("what doesn't change anything doesn't push", () => {
    expect(precisaEmpurrarAoGoogle("confirmed", "confirmed")).toBe(false);
  });
});

describe("the author translated to the timeline", () => {
  it("the three on both sides pass intact", () => {
    expect(autorParaTimeline("user")).toBe("user");
    expect(autorParaTimeline("ai")).toBe("ai");
    expect(autorParaTimeline("contact")).toBe("contact");
  });

  it("SYNC becomes system — and it’s for meaning, not convenience", () => {
    expect(autorParaTimeline("sync")).toBe("system");
  });

  it("unknown value also becomes system, never explodes at runtime", () => {


    expect(autorParaTimeline("um_autor_que_nao_existe")).toBe("system");
  });

  it("NO output is outside the bank CHECK", () => {
    const ofCheck = ["user", "ai", "system", "rule", "contact"];
    for (const entry of ["user", "ai", "system", "contact", "sync", "inventado"]) {
      expect(ofCheck).toContain(autorParaTimeline(entry));
    }
  });
});
