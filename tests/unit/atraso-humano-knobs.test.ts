import { describe, expect, it } from "vitest";

import {
  ATRASO_MAXIMO_MS,
  ATRASO_MINIMO_MS,
  ATRASO_NOTAR_MS,
  MS_POR_CARACTERE,
  atrasoHumanoEfetivo,
  calcularAtrasoHumano,
} from "@/lib/agent-engine/agent/atraso-humano";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { effectiveKnobs } from "@/lib/ai/pacing-knobs";

describe("human delay: default identical to the code before (zero regression)", () => {
  it("module defaults mirror historical values", () => {
    expect(PACING_DEFAULTS.atrasoNotarMs).toBe(ATRASO_NOTAR_MS);
    expect(PACING_DEFAULTS.msPorCaractere).toBe(MS_POR_CARACTERE);
    expect(PACING_DEFAULTS.atrasoMinimoMs).toBe(ATRASO_MINIMO_MS);
    expect(PACING_DEFAULTS.atrasoMaximoMs).toBe(ATRASO_MAXIMO_MS);
  });

  it("without knobs, calculateHumanDelay returns exactly the history (floor and ceiling)", () => {

    expect(calcularAtrasoHumano("Oi, tudo bem?")).toBe(ATRASO_MINIMO_MS);

    expect(calcularAtrasoHumano("a".repeat(4000))).toBe(ATRASO_MAXIMO_MS);

    expect(calcularAtrasoHumano("")).toBe(ATRASO_MINIMO_MS);
  });

  it("delayHumanEffective fills all four with default when absent", () => {
    expect(atrasoHumanoEfetivo(undefined)).toEqual({
      atrasoNotarMs: ATRASO_NOTAR_MS,
      msPorCaractere: MS_POR_CARACTERE,
      atrasoMinimoMs: ATRASO_MINIMO_MS,
      atrasoMaximoMs: ATRASO_MAXIMO_MS,
    });

    expect(atrasoHumanoEfetivo({ msPorCaractere: 10 })).toMatchObject({ msPorCaractere: 10 });
    expect(atrasoHumanoEfetivo({ msPorCaractere: 10 }).atrasoNotarMs).toBe(ATRASO_NOTAR_MS);
  });
});

describe("human delay: knobs per connection change the result", () => {
  it("NOTAR larger pushes the delay up (same text)", () => {
    const text = "Temos sim.";
    const base = calcularAtrasoHumano(text);
    const withNote = calcularAtrasoHumano(text, { atrasoNotarMs: base + 500, atrasoMaximoMs: 10_000 });
    expect(withNote).toBeGreaterThan(base);
  });

  it("BY_CHARACTER greater coverage in larger texts", () => {
    const short = calcularAtrasoHumano("Oi", { msPorCaractere: 50, atrasoMaximoMs: 10_000 });
    const long = calcularAtrasoHumano("a".repeat(40), { msPorCaractere: 50, atrasoMaximoMs: 10_000 });
    expect(long).toBeGreaterThan(short);
  });

  it("connection ceiling is respected (not default 7500)", () => {


    expect(calcularAtrasoHumano("a".repeat(400), { atrasoMaximoMs: 3000 })).toBe(3000);
    expect(calcularAtrasoHumano("a".repeat(400))).toBe(ATRASO_MAXIMO_MS);
  });

  it("connection floor can be smaller than standard floor without loosening anti-ban", () => {


    expect(
      calcularAtrasoHumano("", { atrasoNotarMs: 50, atrasoMinimoMs: 200, atrasoMaximoMs: 5000 }),
    ).toBe(200);

    expect(calcularAtrasoHumano("")).toBe(ATRASO_MINIMO_MS);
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