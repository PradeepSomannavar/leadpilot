import { describe, expect, it } from "vitest";

import {
  MAX_DELAY_MS,
  MIN_DELAY_MS,
  NOTICE_DELAY_MS,
  MS_PER_CHARACTER,
  effectiveHumanDelay,
  calculateHumanDelay,
} from "@/lib/agent-engine/agent/atraso-humano";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { effectiveKnobs } from "@/lib/ai/pacing-knobs";

describe("human delay: default identical to the code before (zero regression)", () => {
  it("module defaults mirror historical values", () => {
    expect(PACING_DEFAULTS.atrasoNotarMs).toBe(NOTICE_DELAY_MS);
    expect(PACING_DEFAULTS.msPorCaractere).toBe(MS_PER_CHARACTER);
    expect(PACING_DEFAULTS.atrasoMinimoMs).toBe(MIN_DELAY_MS);
    expect(PACING_DEFAULTS.atrasoMaximoMs).toBe(MAX_DELAY_MS);
  });

  it("without knobs, calculateHumanDelay returns exactly the history (floor and ceiling)", () => {

    expect(calculateHumanDelay("Oi, tudo bem?")).toBe(MIN_DELAY_MS);

    expect(calculateHumanDelay("a".repeat(4000))).toBe(MAX_DELAY_MS);

    expect(calculateHumanDelay("")).toBe(MIN_DELAY_MS);
  });

  it("delayHumanEffective fills all four with default when absent", () => {
    expect(effectiveHumanDelay(undefined)).toEqual({
      atrasoNotarMs: NOTICE_DELAY_MS,
      msPorCaractere: MS_PER_CHARACTER,
      atrasoMinimoMs: MIN_DELAY_MS,
      atrasoMaximoMs: MAX_DELAY_MS,
    });

    expect(effectiveHumanDelay({ msPorCaractere: 10 })).toMatchObject({ msPorCaractere: 10 });
    expect(effectiveHumanDelay({ msPorCaractere: 10 }).atrasoNotarMs).toBe(NOTICE_DELAY_MS);
  });
});

describe("human delay: knobs per connection change the result", () => {
  it("NOTAR larger pushes the delay up (same text)", () => {
    const text = "Temos sim.";
    const base = calculateHumanDelay(text);
    const withNote = calculateHumanDelay(text, { atrasoNotarMs: base + 500, atrasoMaximoMs: 10_000 });
    expect(withNote).toBeGreaterThan(base);
  });

  it("BY_CHARACTER greater coverage in larger texts", () => {
    const short = calculateHumanDelay("Oi", { msPorCaractere: 50, atrasoMaximoMs: 10_000 });
    const long = calculateHumanDelay("a".repeat(40), { msPorCaractere: 50, atrasoMaximoMs: 10_000 });
    expect(long).toBeGreaterThan(short);
  });

  it("connection ceiling is respected (not default 7500)", () => {


    expect(calculateHumanDelay("a".repeat(400), { atrasoMaximoMs: 3000 })).toBe(3000);
    expect(calculateHumanDelay("a".repeat(400))).toBe(MAX_DELAY_MS);
  });

  it("connection floor can be smaller than standard floor without loosening anti-ban", () => {


    expect(
      calculateHumanDelay("", { atrasoNotarMs: 50, atrasoMinimoMs: 200, atrasoMaximoMs: 5000 }),
    ).toBe(200);

    expect(calculateHumanDelay("")).toBe(MIN_DELAY_MS);
  });
});

describe("effective reader: channel_knobs line about defaults", () => {
  it("without line, effectiveKnobs returns the defaults", () => {
    const eff = effectiveKnobs(null);
    expect(eff.atrasoNotarMs).toBe(PACING_DEFAULTS.atrasoNotarMs);
    expect(eff.msPorCaractere).toBe(PACING_DEFAULTS.msPorCaractere);
    expect(eff.atrasoMinimoMs).toBe(PACING_DEFAULTS.atrasoMinimoMs);
    expect(eff.atrasoMaximoMs).toBe(PACING_DEFAULTS.atrasoMaximoMs);
  });

  it("with line, effectiveKnobs returns the connection value (and null returns the default)", () => {
    const eff = effectiveKnobs(
      {
        atraso_notar_ms: 1200,
        ms_por_caractere: null,
        atraso_minimo_ms: 1500,
        atraso_maximo_ms: 6000,
      } as never,
    );
    expect(eff.atrasoNotarMs).toBe(1200);
    expect(eff.msPorCaractere).toBe(PACING_DEFAULTS.msPorCaractere);
    expect(eff.atrasoMinimoMs).toBe(1500);
    expect(eff.atrasoMaximoMs).toBe(6000);
  });
});