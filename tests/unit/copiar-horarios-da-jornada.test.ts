import { describe, expect, it } from "vitest";

import {
  copiarParaDiasUteis,
  podeCopiarParaDiasUteis,
  resumoDaJornada,
} from "@/lib/agenda/editor-de-jornada";
import type { ScheduleWindow } from "@/lib/schemas/routing";


const t = (text: string) => text;

const MORNING: ScheduleWindow = { dow: 1, start: "08:00", end: "11:30" };
const AFTERNOON: ScheduleWindow = { dow: 1, start: "14:00", end: "18:00" };

function faixasOf(windows: ScheduleWindow[], dow: number) {
  return windows
    .filter((w) => w.dow === dow)
    .map((w) => `${w.start}–${w.end}`)
    .sort();
}

describe("copiarParaDiasUteis", () => {
  it("with schedules on Monday, it takes the same lanes for Tue, Wed, Thu and Fri", () => {
    const copied = copiarParaDiasUteis([MORNING, AFTERNOON]);

    for (const dow of [2, 3, 4, 5]) {
      expect(faixasOf(copied, dow)).toEqual(["08:00–11:30", "14:00–18:00"]);
    }
    expect(faixasOf(copied, 1)).toEqual(["08:00–11:30", "14:00–18:00"]);
  });

  it("Saturday and Sunday remain as they were — the button only promises business days", () => {
    const saturday: ScheduleWindow = { dow: 6, start: "09:00", end: "12:00" };
    const copied = copiarParaDiasUteis([MORNING, saturday]);

    expect(faixasOf(copied, 6)).toEqual(["09:00–12:00"]);
    expect(faixasOf(copied, 0)).toEqual([]);
  });

  it("replaces the target day that already had a different time — that's what the label promises", () => {
    const tuesdayOther: ScheduleWindow = { dow: 2, start: "22:00", end: "23:30" };
    const copied = copiarParaDiasUteis([MORNING, tuesdayOther]);

    expect(faixasOf(copied, 2)).toEqual(["08:00–11:30"]);
    expect(faixasOf(copied, 2)).not.toContain("22:00–23:30");
  });

  it("without any windows you can't invent anything", () => {
    expect(copiarParaDiasUteis([])).toEqual([]);
  });

  it("without any window the button is off — there is nothing to copy", () => {


    expect(podeCopiarParaDiasUteis([])).toBe(false);
    expect(podeCopiarParaDiasUteis([MORNING])).toBe(true);
  });

  it("does not exceed the limit of 50 windows that the route accepts", () => {
    const many: ScheduleWindow[] = Array.from({ length: 11 }, (_, i) => ({
      dow: 1,
      start: `0${i % 10}:00`,
      end: `0${i % 10}:30`,
    }));
    expect(podeCopiarParaDiasUteis(many)).toBe(false);

    const inAccount: ScheduleWindow[] = many.slice(0, 10);
    expect(podeCopiarParaDiasUteis(inAccount)).toBe(true);
  });
});

describe("resumoDaJornada", () => {
  it("shows exactly the days and times that were recorded", () => {
    const recorded: ScheduleWindow[] = [1, 2, 3, 4, 5].map((dow) => ({
      dow,
      start: "08:00",
      end: "11:30",
    }));
    expect(resumoDaJornada(recorded, t)).toEqual(["Mon–Fri 08:00–11:30"]);
  });

  it("groups the same tracks and separates the different ones, without wasting a day", () => {
    const recorded: ScheduleWindow[] = [
      { dow: 1, start: "08:00", end: "11:30" },
      { dow: 5, start: "08:00", end: "11:30" },
      { dow: 1, start: "14:00", end: "18:00" },
      { dow: 3, start: "14:00", end: "18:00" },
    ];
    expect(resumoDaJornada(recorded, t)).toEqual([
      "Mon, Fri 08:00–11:30",
      "Mon, Wed 14:00–18:00",
    ]);
  });

  it("A day that is not followed becomes a list, and never disappears from the summary", () => {
    const recorded: ScheduleWindow[] = [
      { dow: 1, start: "08:00", end: "12:00" },
      { dow: 4, start: "08:00", end: "12:00" },
    ];
    expect(resumoDaJornada(recorded, t)).toEqual(["Mon, Thu 08:00–12:00"]);
  });

  it("nothing recorded says nothing was published", () => {
    expect(resumoDaJornada([], t)).toEqual(["Not published"]);
  });
});
