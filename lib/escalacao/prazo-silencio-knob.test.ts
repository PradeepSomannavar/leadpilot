import { describe, expect, it } from "vitest";

import { lerPrazoDoSilencioManualMinutos } from "@/lib/escalacao/atendimento-manual";

const DEFAULT_MIN = 60;

function withValue(value: unknown): unknown {
  return { routing: { manual_reply_silence_minutes: value } };
}

describe("lerPrazoDoSilencioManualMinutos — company preference", () => {
  it("WITHOUT preference retains documented 60-minute deadline", () => {
    expect(lerPrazoDoSilencioManualMinutos({})).toBe(DEFAULT_MIN);
    expect(lerPrazoDoSilencioManualMinutos({ routing: {} })).toBe(DEFAULT_MIN);
    expect(lerPrazoDoSilencioManualMinutos(null)).toBe(DEFAULT_MIN);
    expect(lerPrazoDoSilencioManualMinutos(undefined)).toBe(DEFAULT_MIN);
    expect(lerPrazoDoSilencioManualMinutos(withValue(null))).toBe(DEFAULT_MIN);
  });

  it("reads integer minutes", () => {
    expect(lerPrazoDoSilencioManualMinutos(withValue(15))).toBe(15);
    expect(lerPrazoDoSilencioManualMinutos(withValue(30))).toBe(30);
  });

  it("accepts 5-minute to 24-hour boundaries; outside uses default", () => {
    expect(lerPrazoDoSilencioManualMinutos(withValue(4))).toBe(DEFAULT_MIN);
    expect(lerPrazoDoSilencioManualMinutos(withValue(5))).toBe(5);
    expect(lerPrazoDoSilencioManualMinutos(withValue(1440))).toBe(1440);
    expect(lerPrazoDoSilencioManualMinutos(withValue(1441))).toBe(DEFAULT_MIN);
  });

  it.each([
    ["vazio", ""],
    ["só espaços", "   "],
    ["texto", "quinze"],
    ["número em texto", "15"],
    ["zero", 0],
    ["negativo", -15],
    ["lixo com numero", "15 min"],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("invalid value (%s) uses 60-minute default", (_label, valueLocal) => {
    expect(lerPrazoDoSilencioManualMinutos(withValue(valueLocal))).toBe(DEFAULT_MIN);
  });
});
