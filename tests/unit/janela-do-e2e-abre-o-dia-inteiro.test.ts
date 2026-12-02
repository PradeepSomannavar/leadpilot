import { describe, it, expect } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { janelaDeEnvioAberta } from "@/lib/agent-engine/pacing/engine";
import { pacingKnobsUpdateSchema, windowIsValid } from "@/lib/ai/pacing-knobs";


function vinteAndFourHours(): Date[] {


  return Array.from({ length: 24 }, (_, h) => new Date(Date.UTC(2026, 7, 31, h, 30, 0)));
}

describe("the window that e2e sets opens all day", () => {
  it("the payload that the spec sends is accepted by the pacing route schema", () => {
    const payload = {
      channel_session_id: "11111111-1111-4111-8111-111111111111",
      window_start_hour: 0,
      window_end_hour: 24,
      allow_sunday: true,
    };

    expect(() => pacingKnobsUpdateSchema.parse(payload)).not.toThrow();

    expect(windowIsValid(0, 24)).toBe(true);
  });

  it("with 0h–24h, no time of day is outside the window", () => {
    const knobs = {
      ...PACING_DEFAULTS,
      windowStartHour: 0,
      windowEndHour: 24,
      allowSunday: true,
    };

    const closed = vinteAndFourHours().filter((t) => !janelaDeEnvioAberta(t, knobs));

    expect(
      closed.map((t) => t.toISOString()),
      "com a janela fixada em 0–24 nenhuma hora pode estar fechada — é isto que tira o relógio do teste",
    ).toEqual([]);
  });

  it("CONTROL: with defaults (7am–10pm) the window closes for part of the day", () => {
    const closed = vinteAndFourHours().filter(
      (t) => !janelaDeEnvioAberta(t, { ...PACING_DEFAULTS, allowSunday: true }),
    );

    expect(
      closed.length,
      "os defaults têm que fechar em alguma hora do dia, senão a sonda está cega",
    ).toBeGreaterThan(0);
  });
});
