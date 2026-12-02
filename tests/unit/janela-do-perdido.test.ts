import { describe, expect, it } from "vitest";

import {
  DIAS_MAXIMO_PARA_REABRIR,
  DIAS_MINIMO_PARA_REABRIR,
  DIAS_PADRAO_PARA_REABRIR,
  diasParaReabrirPerdido,
  perdidoDentroDaJanela,
} from "@/lib/leads/janela-do-perdido";

const NOW = new Date("2026-11-05T12:00:00.000Z");

describe("daysToReopenLost — the option, or null when it is off", () => {
  it("missing key is OFF — all funnel today falls here", () => {
    expect(diasParaReabrirPerdido({})).toBeNull();
    expect(diasParaReabrirPerdido(null)).toBeNull();
    expect(diasParaReabrirPerdido(undefined)).toBeNull();
  });

  it("`0` is OFF, do not 'reopen today's'", () => {
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: 0 })).toBeNull();
  });

  it("value within the range is the configured number", () => {
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: DIAS_MINIMO_PARA_REABRIR })).toBe(1);
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: DIAS_PADRAO_PARA_REABRIR })).toBe(30);
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: DIAS_MAXIMO_PARA_REABRIR })).toBe(3650);
  });

  it("out of range, fractional or text DOES NOT open any window", () => {


    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: -1 })).toBeNull();
    expect(
      diasParaReabrirPerdido({ reabrir_perdido_dias: DIAS_MAXIMO_PARA_REABRIR + 1 }),
    ).toBeNull();
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: 1.5 })).toBeNull();
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: "30" })).toBeNull();
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: null })).toBeNull();
    expect(diasParaReabrirPerdido({ reabrir_perdido_dias: true })).toBeNull();
  });
});

describe("lostInsideTheWindow — the date of the loss, against the window", () => {
  it("lost 5 minutes ago is within 30 days", () => {
    expect(perdidoDentroDaJanela("2026-11-05T11:55:00.000Z", 30, NOW)).toBe(true);
  });

  it("lost 60 days ago is OUT of 30 — this is the case where the issue requires creating a new card", () => {
    expect(perdidoDentroDaJanela("2026-09-06T12:00:00.000Z", 30, NOW)).toBe(false);
  });

  it("the limit is INCLUSIVE: exactly 30 days ago it still reopens", () => {
    expect(perdidoDentroDaJanela("2026-10-06T12:00:00.000Z", 30, NOW)).toBe(true);
    expect(perdidoDentroDaJanela("2026-10-06T11:59:59.999Z", 30, NOW)).toBe(false);
  });

  it("missing or illegible date counts as OUT — recency is not invented", () => {
    expect(perdidoDentroDaJanela(null, 30, NOW)).toBe(false);
    expect(perdidoDentroDaJanela(undefined, 30, NOW)).toBe(false);
    expect(perdidoDentroDaJanela("ontem", 30, NOW)).toBe(false);
  });
});
