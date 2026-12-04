import { describe, expect, it } from "vitest";

import { automationRulesHandler } from "./engine.handler";
import { gatilhoDaTransicao } from "@/lib/agenda/laco";
import { ENTIDADE_ESPERADA_POR_GATILHO, TRIGGER_EVENTS } from "@/lib/schemas/webhooks";

describe("automation triggers", () => {
  it("handler subscribes to exactly the options offered by the screen", () => {
    expect([...automationRulesHandler.events].sort()).toEqual([...TRIGGER_EVENTS].sort());
  });

  it("every trigger declares the entity expected by the engine guard", () => {
    for (const trigger of TRIGGER_EVENTS) {
      expect(ENTIDADE_ESPERADA_POR_GATILHO[trigger], trigger).toBeTruthy();
    }
  });

  it("every calendar-emitted trigger is recognized by the engine", () => {


    const ofCalendar = new Set(
      (
        [
          [null, "pending"],
          [null, "confirmed"],
          ["pending", "confirmed"],
          ["confirmed", "rescheduled"],
          ["confirmed", "cancelled"],

          ["confirmed", "completed"],
          ["confirmed", "no_show"],
        ] as const
      )
        .map(([from, to]) => gatilhoDaTransicao(from, to))
        .filter((g): g is string => g !== null),
    );

    expect(ofCalendar.size).toBeGreaterThan(0);
    for (const trigger of ofCalendar) {
      expect(TRIGGER_EVENTS as readonly string[], trigger).toContain(trigger);
      expect(ENTIDADE_ESPERADA_POR_GATILHO[trigger as keyof typeof ENTIDADE_ESPERADA_POR_GATILHO])
        .toBe("calendar_appointment");
    }
  });
});
