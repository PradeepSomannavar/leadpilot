// @vitest-environment node
import { describe, expect, it } from "vitest";
import { horarioLivreDaBancada } from "./semear-jornadas";

const preferred = "2026-10-28T20:00:00.000Z";
const interval = (starts_at: string, ends_at: string) => ({ starts_at, ends_at });

describe("fictional story times without touching other people's calendars", () => {
  it("uses the free preferred slot, including when adjacent to another appointment's start or end", () => {
    const busy = [
      interval("2026-10-28T19:30:00.000Z", preferred),
      interval("2026-10-28T20:30:00.000Z", "2026-10-28T21:00:00.000Z"),
    ];
    expect(horarioLivreDaBancada(preferred, busy)).toBe(preferred);
  });

  it("avoids overlapping intervals and retains the half-hour duration", () => {
    const busy = [
      interval("2026-10-28T20:15:00.000Z", "2026-10-28T20:45:00.000Z"),
      interval(preferred, "2026-10-28T20:30:00.000Z"),
    ];
    const before = structuredClone(busy);
    expect(horarioLivreDaBancada(preferred, busy)).toBe("2026-10-28T21:00:00.000Z");
    expect(busy).toEqual(before);
  });

  it("reuses its own choice across scenes even when the original preference becomes free", () => {
    const own = interval("2026-10-28T20:30:00.000Z", "2026-10-28T21:00:00.000Z");
    expect(horarioLivreDaBancada(preferred, [], own)).toBe(own.starts_at);
  });

  it("respects the rescheduled day and retains that choice when repeating the scene", () => {
    const old = interval(preferred, "2026-10-28T20:30:00.000Z");
    const newDay = "2026-10-29T20:00:00.000Z";
    const busyLocal = interval(newDay, "2026-10-29T20:30:00.000Z");
    const chosen = horarioLivreDaBancada(newDay, [busyLocal], old);
    expect(chosen).toBe("2026-10-29T20:30:00.000Z");
    expect(
      horarioLivreDaBancada(newDay, [], interval(chosen, "2026-10-29T21:00:00.000Z")),
    ).toBe(chosen);
  });

  it("does not silently change days when the workbench is occupied until local midnight", () => {
    expect(() =>
      horarioLivreDaBancada(preferred, [interval(preferred, "2026-10-29T03:00:00.000Z")]),
    ).toThrow("dia escolhido");
  });

  it("keeps the scene pending if another reservation occupies the chosen time", () => {
    const own = interval(preferred, "2026-10-28T20:30:00.000Z");
    expect(() => horarioLivreDaBancada(preferred, [own], own)).toThrow("horário próprio");
  });
});
