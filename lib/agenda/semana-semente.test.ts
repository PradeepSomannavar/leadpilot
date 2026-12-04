import { describe, expect, it } from "vitest";

import { ancoraLocalDoDia, diaDeHojeNoFuso, semanaSemente } from "./semana-semente";
import { diaLocalISO } from "./fuso";

const SP = "America/Sao_Paulo";

describe("the week the calendar opens", () => {
  it("on Saturday night in São Paulo it is SATURDAY's week, even when UTC is already Sunday", () => {
    const { de: from } = semanaSemente(new Date("2026-09-20T00:30:00Z"), SP);
    expect(diaLocalISO(from, SP)).toBe("2026-09-13");
  });

  it("in the SERVER timezone (UTC), the same instant falls next week — the divergence exists", () => {
    const { de: from } = semanaSemente(new Date("2026-09-20T00:30:00Z"), "UTC");
    expect(diaLocalISO(from, "UTC")).toBe("2026-09-20");
  });

  it("after São Paulo midnight both rules agree again", () => {
    const instant = new Date("2026-09-20T03:30:00Z");
    expect(diaLocalISO(semanaSemente(instant, SP).de, SP)).toBe("2026-09-20");
    expect(diaLocalISO(semanaSemente(instant, "UTC").de, "UTC")).toBe("2026-09-20");
  });

  it("starts Sunday and ends next Sunday exclusively", () => {
    const { de: from, ate: until } = semanaSemente(new Date("2026-09-16T15:00:00Z"), SP);
    expect(diaLocalISO(from, SP)).toBe("2026-09-13");
    expect(diaLocalISO(until, SP)).toBe("2026-09-20");
    expect(from.getTime()).toBeLessThan(until.getTime());
  });

  it("the week starts at LOCAL MIDNIGHT, not UTC midnight", () => {
    const { de: from } = semanaSemente(new Date("2026-09-16T15:00:00Z"), SP);
    expect(from.toISOString()).toBe("2026-09-13T03:00:00.000Z");
  });

  it("crosses daylight-saving transitions without losing or inventing an hour", () => {
    const timezone = "Australia/Sydney";
    const { de: from, ate: until } = semanaSemente(new Date("2026-10-06T12:00:00Z"), timezone);
    expect(diaLocalISO(from, timezone)).toBe("2026-10-04");
    expect(diaLocalISO(until, timezone)).toBe("2026-10-11");
    const hours = (until.getTime() - from.getTime()) / 3_600_000;
    expect(hours).toBe(167);
  });
});

describe("today in the organization's timezone", () => {
  it("crosses the boundary as a DATE, with the local anchor on the same day", () => {
    const instant = new Date("2026-09-20T00:30:00Z");
    expect(diaDeHojeNoFuso(instant, SP)).toBe("2026-09-19");
    expect(diaDeHojeNoFuso(instant, "UTC")).toBe("2026-09-20");

    const anchor = ancoraLocalDoDia("2026-09-19");
    expect(anchor.getFullYear()).toBe(2026);
    expect(anchor.getMonth()).toBe(8);
    expect(anchor.getDate()).toBe(19);
  });

  it("the anchor is at NOON — midnight would be one step from changing days", () => {
    expect(ancoraLocalDoDia("2026-09-19").getHours()).toBe(12);
  });
});
