import { describe, expect, it } from "vitest";

import {
  MAX_DURATION_MIN,
  MIN_DURATION_MIN,
  isSelectedDurationValid,
} from "@/lib/calendar/duration-selected";
import { partsInTimeZone } from "@/lib/calendar/time-zone";
import {
  availableSlots,
  type CalendarWorkingHours,
  type BusyTime,
  type Slot,
  type AppointmentType,
} from "@/lib/calendar/available-slots";

const SP = "America/Sao_Paulo";

const MORNING: CalendarWorkingHours = {
  timezone: SP,
  windows: [{ dow: 1, start: "09:00", end: "12:00" }],
};

const THIRTY_MINUTE_APPOINTMENT: AppointmentType = {
  duracaoMin: 30,
  bufferAntesMin: 0,
  bufferDepoisMin: 0,
  avisoMinimoMin: 0,
  janelaDias: 60,
};

const DAY = { de: new Date("2026-03-09T00:00:00Z"), ate: new Date("2026-03-09T23:59:59Z") };
const NOW = new Date("2026-03-01T12:00:00Z");

function hours(slots: Slot[]): string[] {
  return slots.map((s) => {
    const p = partsInTimeZone(s.inicio, SP);
    return `${String(p.hora).padStart(2, "0")}:${String(p.minuto).padStart(2, "0")}`;
  });
}

function minutesEach(slots: Slot[]): number[] {
  return slots.map((s) => (s.fim.getTime() - s.inicio.getTime()) / 60_000);
}

function grid(extra: { duracaoMin?: number | null; ocupados?: BusyTime[]; tipo?: AppointmentType } = {}) {
  return availableSlots({
    jornada: MORNING,
    excecoes: [],
    ocupados: extra.ocupados ?? [],
    tipo: extra.tipo ?? THIRTY_MINUTE_APPOINTMENT,
    ...DAY,
    agora: NOW,
    ...(extra.duracaoMin !== undefined ? { duracaoMin: extra.duracaoMin } : {}),
  });
}

describe("the chosen duration is the slot length", () => {
  it("90 minutes generates 90-minute slots, not 30-minute slots", () => {
    const slots = grid({ duracaoMin: 90 });
    expect(minutesEach(slots)).toEqual([90, 90, 90, 90]);
    expect(hours(slots)).toEqual(["09:00", "09:30", "10:00", "10:30"]);
  });

  it("without a choice the service duration applies — the default is unchanged", () => {
    expect(minutesEach(grid())).toEqual([30, 30, 30, 30, 30, 30]);
    expect(hours(grid())).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"]);
  });

  it("the grid STEP does not change with the chosen duration — only its requirements do", () => {
    const with90 = hours(grid({ duracaoMin: 90 }));
    expect(with90.slice(0, 2)).toEqual(["09:00", "09:30"]);
  });

  it("the type's explicit interval still controls the step", () => {
    const slots = grid({ duracaoMin: 60, tipo: { ...THIRTY_MINUTE_APPOINTMENT, intervaloMin: 15 } });
    expect(hours(slots)).toEqual([
      "09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00",
    ]);
    expect(minutesEach(slots).every((m) => m === 60)).toBe(true);
  });
});

describe("the chosen duration cannot overlap another appointment", () => {
  const BUSY_10H: BusyTime[] = [
    { inicio: new Date("2026-03-09T13:00:00Z"), fim: new Date("2026-03-09T13:30:00Z") },
  ];

  it("for 30 minutes the appointment blocks only its own time", () => {
    expect(hours(grid({ ocupados: BUSY_10H }))).toEqual([
      "09:00", "09:30", "10:30", "11:00", "11:30",
    ]);
  });

  it("for 90 minutes, 09:00 and 09:30 disappear — they would overlap the appointment", () => {
    expect(hours(grid({ duracaoMin: 90, ocupados: BUSY_10H }))).toEqual(["10:30"]);
  });

  it("a free 60-minute gap offers nothing for 90 but offers a 60-minute slot", () => {
    const twoBusy: BusyTime[] = [
      { inicio: new Date("2026-03-09T12:00:00Z"), fim: new Date("2026-03-09T13:00:00Z") }, // 09:00–10:00
      { inicio: new Date("2026-03-09T14:00:00Z"), fim: new Date("2026-03-09T15:00:00Z") }, // 11:00–12:00
    ];
    expect(hours(grid({ duracaoMin: 60, ocupados: twoBusy }))).toEqual(["10:00"]);
    expect(grid({ duracaoMin: 90, ocupados: twoBusy })).toEqual([]);
  });

  it("the type buffer inflates the chosen-length slot, not the default template", () => {
    const neighbor: BusyTime[] = [
      { inicio: new Date("2026-03-09T14:30:00Z"), fim: new Date("2026-03-09T15:00:00Z") }, // 11:30–12:00
    ];
    const slots = grid({
      duracaoMin: 90,
      ocupados: neighbor,
      tipo: { ...THIRTY_MINUTE_APPOINTMENT, bufferDepoisMin: 15 },
    });
    expect(hours(slots)).toEqual(["09:00", "09:30"]);
  });
});

describe("the 5–1440-minute range is defined by one rule", () => {
  it("accepts both endpoints and the middle", () => {
    expect(isSelectedDurationValid(MIN_DURATION_MIN)).toBe(true);
    expect(isSelectedDurationValid(90)).toBe(true);
    expect(isSelectedDurationValid(MAX_DURATION_MIN)).toBe(true);
  });

  it("rejects out-of-range values, fractions, and non-numbers", () => {
    expect(isSelectedDurationValid(4)).toBe(false);
    expect(isSelectedDurationValid(1441)).toBe(false);
    expect(isSelectedDurationValid(0)).toBe(false);
    expect(isSelectedDurationValid(-30)).toBe(false);
    expect(isSelectedDurationValid(30.5)).toBe(false);
    expect(isSelectedDurationValid(Number.NaN)).toBe(false);
    expect(isSelectedDurationValid(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isSelectedDurationValid("90")).toBe(false);
    expect(isSelectedDurationValid(null)).toBe(false);
    expect(isSelectedDurationValid(undefined)).toBe(false);
  });

  it("an invalid value escaping the caller does NOT become an absurd slot", () => {
    expect(minutesEach(grid({ duracaoMin: 0 }))).toEqual([30, 30, 30, 30, 30, 30]);
    expect(minutesEach(grid({ duracaoMin: 3 }))).toEqual([30, 30, 30, 30, 30, 30]);
    expect(minutesEach(grid({ duracaoMin: null }))).toEqual([30, 30, 30, 30, 30, 30]);
  });
});

describe("the request window remains respected with the chosen duration", () => {
  it("the slot does not extend past the published window", () => {
    const slots = grid({ duracaoMin: 90 });
    const last = slots[slots.length - 1]!;
    const end = partsInTimeZone(last.fim, SP);
    expect(`${String(end.hora).padStart(2, "0")}:${String(end.minuto).padStart(2, "0")}`).toBe("12:00");
  });

  it("a time fitting only 30 minutes is not offered when the requested window is 45", () => {
    const short: CalendarWorkingHours = {
      timezone: SP,
      windows: [{ dow: 1, start: "09:00", end: "09:45" }],
    };
    const slots = availableSlots({
      jornada: short,
      excecoes: [],
      ocupados: [],
      tipo: THIRTY_MINUTE_APPOINTMENT,
      ...DAY,
      agora: NOW,
      duracaoMin: 45,
    });
    expect(hours(slots)).toEqual(["09:00"]);
    expect(minutesEach(slots)).toEqual([45]);
  });
});
