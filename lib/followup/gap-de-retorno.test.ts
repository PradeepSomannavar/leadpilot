import { describe, expect, it } from "vitest";

import {
  DEFAULT_THRESHOLD_MINUTES,
  MAX_THRESHOLD_MINUTES,
  MIN_THRESHOLD_MINUTES,
  gapQualificaRetorno,
  limiarDaTela,
  limiarValido,
  minutosDoLimiar,
  segmentoCasa,
} from "./gap-de-retorno";

const NOW = new Date("2026-09-20T12:00:00.000Z");

function has(minutesLocal: number): Date {
  return new Date(NOW.getTime() - minutesLocal * 60_000);
}

describe("minutosDoLimiar / limiarDaTela", () => {
  it("persisted default is 1 day", () => {
    expect(minutosDoLimiar(1, "days")).toBe(DEFAULT_THRESHOLD_MINUTES);
    expect(DEFAULT_THRESHOLD_MINUTES).toBe(1440);
  });

  it("maximum 90 days, minimum 1 hour", () => {
    expect(minutosDoLimiar(90, "days")).toBe(MAX_THRESHOLD_MINUTES);
    expect(minutosDoLimiar(1, "hours")).toBe(MIN_THRESHOLD_MINUTES);
    expect(limiarValido(MAX_THRESHOLD_MINUTES)).toBe(true);
    expect(limiarValido(MIN_THRESHOLD_MINUTES)).toBe(true);
    expect(limiarValido(MIN_THRESHOLD_MINUTES - 1)).toBe(false);
    expect(limiarValido(MAX_THRESHOLD_MINUTES + 1)).toBe(false);
  });

  it("UI reconstructs largest whole unit", () => {
    expect(limiarDaTela(1440)).toEqual({ valor: 1, unidade: "days" });
    expect(limiarDaTela(2880)).toEqual({ valor: 2, unidade: "days" });
    expect(limiarDaTela(120)).toEqual({ valor: 2, unidade: "hours" });
    expect(limiarDaTela(90)).toEqual({ valor: 90, unidade: "minutes" });
  });

  it("round trips invent no minutes", () => {
    for (const minutes of [60, 90, 1440, 10_080, MAX_THRESHOLD_MINUTES]) {
      const screen = limiarDaTela(minutes);
      expect(minutosDoLimiar(screen.valor, screen.unidade)).toBe(minutes);
    }
  });
});

describe("gapQualificaRetorno", () => {
  it("first-ever inbound is not a return", () => {
    expect(gapQualificaRetorno(null, NOW, 1440)).toBe(false);
  });

  it("one minute below threshold does not trigger; exact threshold does", () => {
    expect(gapQualificaRetorno(has(1439), NOW, 1440)).toBe(false);
    expect(gapQualificaRetorno(has(1440), NOW, 1440)).toBe(true);
    expect(gapQualificaRetorno(has(1441), NOW, 1440)).toBe(true);
  });

  it("minute-scale bursts are not returns even at minimum threshold", () => {
    expect(gapQualificaRetorno(has(8), NOW, 60)).toBe(false);
    expect(gapQualificaRetorno(has(60), NOW, 60)).toBe(true);
  });

  it("out-of-range thresholds never bypass caps", () => {
    expect(gapQualificaRetorno(has(10), NOW, 5)).toBe(false);
    expect(gapQualificaRetorno(has(MAX_THRESHOLD_MINUTES + 10), NOW, MAX_THRESHOLD_MINUTES + 1)).toBe(
      false,
    );
  });
});

describe("segmentoCasa", () => {
  it("absent segment includes everyone; one common tag suffices", () => {
    expect(segmentoCasa([], ["vip"])).toBe(true);
    expect(segmentoCasa(["vip"], ["vip", "novo"])).toBe(true);
    expect(segmentoCasa(["vip"], ["novo"])).toBe(false);
  });
});
