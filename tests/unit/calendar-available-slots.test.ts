import { describe, expect, it } from "vitest";

import { partsInTimeZone } from "@/lib/calendar/time-zone";
import {
  availableSlots,
  mergeRanges,
  type MinuteRange,
  type DateException,
  type CalendarWorkingHours,
  type BusyTime,
  type Slot,
  type AppointmentType,
} from "@/lib/calendar/available-slots";

const SP = "America/Sao_Paulo";


const JOURNEY_SALES: CalendarWorkingHours = {
  timezone: SP,
  windows: [1, 2, 3, 4, 5].flatMap((dow) => [
    { dow, start: "09:00", end: "12:00" },
    { dow, start: "13:00", end: "18:00" },
  ]),
};

const QUERY_OF_1_H: AppointmentType = {
  duracaoMin: 60,
  bufferAntesMin: 0,
  bufferDepoisMin: 0,
  avisoMinimoMin: 0,
  janelaDias: 60,
};


function hours(slots: Slot[], timezone = SP): string[] {
  return slots.map((s) => {
    const p = partsInTimeZone(s.inicio, timezone);
    return `${String(p.hora).padStart(2, "0")}:${String(p.minuto).padStart(2, "0")}`;
  });
}


function daysEHours(slots: Slot[], timezone = SP): string[] {
  return slots.map((s) => {
    const p = partsInTimeZone(s.inicio, timezone);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${p.ano}-${two(p.mes)}-${two(p.dia)} ${two(p.hora)}:${two(p.minuto)}`;
  });
}


function dayOf(dateISO: string): { de: Date; ate: Date } {
  return { de: new Date(`${dateISO}T00:00:00Z`), ate: new Date(`${dateISO}T23:59:59Z`) };
}

describe("the published journey is what opens the agenda", () => {
  it("day without a published window is ZERO hours — not 24/7", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [] },
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(slots).toEqual([]);
  });

  it("Sunday has no window in the commercial day, so there is no schedule", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-08"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(slots).toEqual([]);
  });

  it("lunch divides the day into two windows, and there is no time left at 12pm", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual([
      "09:00", "10:00", "11:00",
      "13:00", "14:00", "15:00", "16:00", "17:00",
    ]);
  });

  it("the last slot needs to FIT in the window: 50min duration does not generate one at 17:30", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "10:30" }] },
      excecoes: [],
      ocupados: [],
      tipo: { ...QUERY_OF_1_H, duracaoMin: 50, intervaloMin: 30 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["09:00", "09:30"]);
  });

  it("grid interval is independent of duration", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "12:00" }] },
      excecoes: [],
      ocupados: [],
      tipo: { ...QUERY_OF_1_H, duracaoMin: 60, intervaloMin: 30 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00"]);
  });
});

describe("what is already marked leaves the grid — with the buffers around it", () => {
  const busyOf14: BusyTime[] = [
    { inicio: new Date("2026-03-09T17:00:00Z"), fim: new Date("2026-03-09T18:00:00Z") },
  ];

  it("no buffering, only the appointment time disappears", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: busyOf14,
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual([
      "09:00", "10:00", "11:00",
      "13:00", "15:00", "16:00", "17:00",
    ]);
  });

  it("with 15 minutes of buffering on both sides, the neighbor that STOPS also leaves", () => {


    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: busyOf14,
      tipo: { ...QUERY_OF_1_H, bufferAntesMin: 15, bufferDepoisMin: 15 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00", "11:00", "16:00", "17:00"]);
  });

  it("appointment that ends exactly when the slot starts DOES NOT block (no buffering)", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "11:00" }] },
      excecoes: [],
      ocupados: [
        { inicio: new Date("2026-03-09T11:00:00Z"), fim: new Date("2026-03-09T12:00:00Z") },
      ],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00"]);
  });
});

describe("the two time cuts: minimum notice and scheduling window", () => {
  it("minimum notice eats the beginning of the day", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: { ...QUERY_OF_1_H, avisoMinimoMin: 120 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-09T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["11:00", "13:00", "14:00", "15:00", "16:00", "17:00"]);
  });

  it("the scheduling window cuts the distant future", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: { ...QUERY_OF_1_H, janelaDias: 2 },
      de: new Date("2026-03-09T00:00:00Z"),
      ate: new Date("2026-03-20T23:59:59Z"),
      agora: new Date("2026-03-09T12:00:00Z"),
    });

    const days = new Set(daysEHours(slots).map((s) => s.slice(0, 10)));
    expect([...days].sort()).toEqual(["2026-03-09", "2026-03-10", "2026-03-11"]);
    expect(daysEHours(slots).filter((s) => s.startsWith("2026-03-11"))).toEqual([
      "2026-03-11 09:00",
    ]);
  });

  it("time that has already passed does not appear, even without minimal notice", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-09T19:00:00Z"),
    });
    expect(hours(slots)).toEqual(["16:00", "17:00"]);
  });
});

describe("exceptions by date — what the weekly journey cannot say", () => {
  it("exception that blocks the entire day resets that day, and only that day", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-10", indisponivel: true, inicioMinuto: 0, fimMinuto: 1440 },
    ];
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      de: new Date("2026-03-09T00:00:00Z"),
      ate: new Date("2026-03-11T23:59:59Z"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    const days = new Set(daysEHours(slots).map((s) => s.slice(0, 10)));
    expect([...days].sort()).toEqual(["2026-03-09", "2026-03-11"]);
  });

  it("exception with opening hours on a Saturday that the day does not have", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-14", indisponivel: false, inicioMinuto: 9 * 60, fimMinuto: 12 * 60 },
    ];
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-14"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00", "11:00"]);
  });

  it("exception with time REPLACES the day's journey, does not add to it", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: false, inicioMinuto: 15 * 60, fimMinuto: 17 * 60 },
    ];
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["15:00", "16:00"]);
  });

  it("unavailable IN THE MIDDLE of the day it only takes away those hours — the rest of the day continues", () => {


    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 12 * 60, fimMinuto: 14 * 60 },
    ];
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "18:00" }] },
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual([
      "09:00", "10:00", "11:00",
      "14:00", "15:00", "16:00", "17:00",
    ]);
  });

  it("subtracting in the middle splits the window into TWO, and the grid is reborn in each piece", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 10 * 60, fimMinuto: 11 * 60 },
    ];
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "13:00" }] },
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["09:00", "11:00", "12:00"]);
  });

  it("available AND unavailable on the same day: the second subtracts what the first opened", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: false, inicioMinuto: 9 * 60, fimMinuto: 12 * 60 },
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 10 * 60, fimMinuto: 11 * 60 },
    ];
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["09:00", "11:00"]);
  });

  it("full-day block WINS same-day available exception — decided, not accidental", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: false, inicioMinuto: 9 * 60, fimMinuto: 12 * 60 },
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 0, fimMinuto: 1440 },
    ];
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(slots).toEqual([]);
  });

  it("ADJACENCE IS NOT OVERLAPPING: blocking that ends at 12pm does not eat the 12pm slot", () => {


    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 10 * 60, fimMinuto: 12 * 60 },
    ];
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "12:00", end: "15:00" }] },
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["12:00", "13:00", "14:00"]);
  });

  it("block that touches the END of the window also does not touch it", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 12 * 60, fimMinuto: 14 * 60 },
    ];
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "12:00" }] },
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00", "11:00"]);
  });

  it("two disjoint blocks on the same day remove both", () => {
    const exceptions: DateException[] = [
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 15 * 60, fimMinuto: 16 * 60 },
      { data: "2026-03-09", indisponivel: true, inicioMinuto: 10 * 60, fimMinuto: 11 * 60 },
    ];
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "18:00" }] },
      excecoes: exceptions,
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual([
      "09:00", "11:00", "12:00", "13:00", "14:00", "16:00", "17:00",
    ]);
  });

  it("OVERLAPPING blocks give the same result in any registration order", () => {
    const common = {
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "18:00" }] },
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    };
    const a: DateException = {
      data: "2026-03-09", indisponivel: true, inicioMinuto: 600, fimMinuto: 720,
    };
    const b: DateException = {
      data: "2026-03-09", indisponivel: true, inicioMinuto: 660, fimMinuto: 780,
    };
    const inOrder = availableSlots({ ...common, excecoes: [a, b] });
    const inOther = availableSlots({ ...common, excecoes: [b, a] });

    expect(hours(inOrder)).toEqual(hours(inOther));

    expect(hours(inOrder)).toEqual([
      "09:00", "13:00", "14:00", "15:00", "16:00", "17:00",
    ]);
  });
});

describe("time zone — where the naive schedule breaks down", () => {
  it("the change of daylight saving time does not change the day's wall time", () => {
    const journey: CalendarWorkingHours = {
      timezone: SP,
      windows: [
        { dow: 6, start: "09:00", end: "11:00" },
        { dow: 1, start: "09:00", end: "11:00" },
      ],
    };
    const slots = availableSlots({
      jornada: journey,
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      de: new Date("2018-11-03T00:00:00Z"),
      ate: new Date("2018-11-06T00:00:00Z"),
      agora: new Date("2018-10-01T12:00:00Z"),
    });

    expect(hours(slots)).toEqual(["09:00", "10:00", "09:00", "10:00"]);


    expect(slots.map((s) => s.inicio.toISOString())).toEqual([
      "2018-11-03T12:00:00.000Z",
      "2018-11-03T13:00:00.000Z",
      "2018-11-05T11:00:00.000Z",
      "2018-11-05T12:00:00.000Z",
    ]);
  });

  it("attendant and consultant in different time zones see the SAME instant", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "11:00" }] },
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });


    expect(hours(slots, SP)).toEqual(["09:00", "10:00"]);


    expect(hours(slots, "America/Manaus")).toEqual(["08:00", "09:00"]);
    expect(hours(slots, "UTC")).toEqual(["12:00", "13:00"]);
  });

  it("the journey of a time zone, the commitment in UTC: the conflict is resolved instantly", () => {
    const slots = availableSlots({
      jornada: { timezone: "America/Manaus", windows: [{ dow: 1, start: "09:00", end: "12:00" }] },
      excecoes: [],
      ocupados: [


        { inicio: new Date("2026-03-09T14:00:00Z"), fim: new Date("2026-03-09T15:00:00Z") },
      ],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots, "America/Manaus")).toEqual(["09:00", "11:00"]);
  });
});

describe("the queried range", () => {
  it("slots come in chronological order", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      de: new Date("2026-03-09T00:00:00Z"),
      ate: new Date("2026-03-11T23:59:59Z"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    const instants = slots.map((s) => s.inicio.getTime());
    expect(instants).toEqual([...instants].sort((a, b) => a - b));
    expect(instants.length).toBeGreaterThan(0);
  });

  it("`de` and `ate` cut: consulted half day returns half day of schedules", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      de: new Date("2026-03-09T16:00:00Z"),
      ate: new Date("2026-03-09T21:00:00Z"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["13:00", "14:00", "15:00", "16:00", "17:00"]);
  });
});

describe("the grid is anchored in the JOURNEY, not in the piece that is left", () => {
  const DAY_WHOLE: CalendarWorkingHours = {
    timezone: SP,
    windows: [{ dow: 1, start: "09:00", end: "18:00" }],
  };

  it("off-grid blocking does not shift entire afternoon times", () => {
    const slots = availableSlots({
      jornada: DAY_WHOLE,
      excecoes: [
        { data: "2026-03-09", indisponivel: true, inicioMinuto: 630, fimMinuto: 690 },
      ],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual([
      "09:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00",
    ]);
  });

  it("the free end-of-day slot continues to be offered", () => {


    const slots = availableSlots({
      jornada: DAY_WHOLE,
      excecoes: [
        { data: "2026-03-09", indisponivel: true, inicioMinuto: 630, fimMinuto: 690 },
      ],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toContain("17:00");
  });

  it("the SAME meeting as a block or as an appointment returns the SAME times", () => {


    const common = {
      jornada: DAY_WHOLE,
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    };
    const howLock = availableSlots({
      ...common,
      excecoes: [
        { data: "2026-03-09", indisponivel: true, inicioMinuto: 735, fimMinuto: 795 },
      ],
      ocupados: [],
    });
    const howCommitment = availableSlots({
      ...common,
      excecoes: [],
      ocupados: [
        {
          inicio: new Date("2026-03-09T15:15:00Z"),
          fim: new Date("2026-03-09T16:15:00Z"),
        },
      ],
    });
    expect(hours(howLock)).toEqual(hours(howCommitment));
  });
});

describe("the buffer is valid against the LOCK, not only against the commitment", () => {
  it("the slot that touches the block by the buffer is not offered", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "18:00" }] },
      excecoes: [
        { data: "2026-03-09", indisponivel: true, inicioMinuto: 720, fimMinuto: 840 },
      ],
      ocupados: [],
      tipo: { ...QUERY_OF_1_H, bufferAntesMin: 15, bufferDepoisMin: 15 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00", "15:00", "16:00", "17:00"]);
  });

  it("blocking and committing to the same buffer return the same times", () => {
    const common = {
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "18:00" }] },
      tipo: { ...QUERY_OF_1_H, bufferAntesMin: 15, bufferDepoisMin: 15 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    };
    const byLock = availableSlots({
      ...common,
      excecoes: [
        { data: "2026-03-09", indisponivel: true, inicioMinuto: 720, fimMinuto: 840 },
      ],
      ocupados: [],
    });
    const byCommitment = availableSlots({
      ...common,
      excecoes: [],
      ocupados: [
        {
          inicio: new Date("2026-03-09T15:00:00Z"),
          fim: new Date("2026-03-09T17:00:00Z"),
        },
      ],
    });
    expect(hours(byLock)).toEqual(hours(byCommitment));
  });

  it("asymmetric buffer protects the right side of each slot", () => {
    const slots = availableSlots({
      jornada: { timezone: SP, windows: [{ dow: 1, start: "09:00", end: "18:00" }] },
      excecoes: [],
      ocupados: [
        {
          inicio: new Date("2026-03-09T15:00:00Z"),
          fim: new Date("2026-03-09T16:00:00Z"),
        },
      ],
      tipo: { ...QUERY_OF_1_H, bufferAntesMin: 60, bufferDepoisMin: 0 },
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });


    expect(hours(slots)).toEqual(["09:00", "10:00", "11:00", "14:00", "15:00", "16:00", "17:00"]);
  });
});

describe("overlapping tracks cannot generate the same time twice", () => {
  it("two overlapping journey windows count as one", () => {
    const slots = availableSlots({
      jornada: {
        timezone: SP,
        windows: [
          { dow: 1, start: "09:00", end: "12:00" },
          { dow: 1, start: "10:00", end: "13:00" },
        ],
      },
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00", "11:00", "12:00"]);
  });

  it("two available exceptions that overlap count as one", () => {
    const slots = availableSlots({
      jornada: JOURNEY_SALES,
      excecoes: [
        { data: "2026-03-14", indisponivel: false, inicioMinuto: 540, fimMinuto: 720 },
        { data: "2026-03-14", indisponivel: false, inicioMinuto: 600, fimMinuto: 780 },
      ],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-14"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "10:00", "11:00", "12:00"]);
  });

  it("subtraction does NOT fix overlap by accident", () => {
    const slots = availableSlots({
      jornada: {
        timezone: SP,
        windows: [
          { dow: 1, start: "09:00", end: "12:00" },
          { dow: 1, start: "10:00", end: "13:00" },
        ],
      },
      excecoes: [
        { data: "2026-03-09", indisponivel: true, inicioMinuto: 600, fimMinuto: 660 },
      ],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      ...dayOf("2026-03-09"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    expect(hours(slots)).toEqual(["09:00", "11:00", "12:00"]);
  });
});

describe("in the summer time jump, two times cannot be the same instant", () => {
  it("the time that does not exist does not become a duplicate slot", () => {
    const slots = availableSlots({
      jornada: {
        timezone: "America/New_York",
        windows: [{ dow: 0, start: "01:00", end: "05:00" }],
      },
      excecoes: [],
      ocupados: [],
      tipo: QUERY_OF_1_H,
      de: new Date("2026-03-08T00:00:00Z"),
      ate: new Date("2026-03-09T12:00:00Z"),
      agora: new Date("2026-03-01T12:00:00Z"),
    });
    const instants = slots.map((s) => s.inicio.toISOString());
    expect(new Set(instants).size).toBe(instants.length);
    expect(instants).toEqual([
      "2026-03-08T06:00:00.000Z",
      "2026-03-08T07:00:00.000Z",
      "2026-03-08T08:00:00.000Z",
    ]);
  });
});

describe("uniteBands — the correction at the origin, measured without passing through the engine", () => {
  const f = (start: number, end: number): MinuteRange => ({ inicio: start, fim: end });

  it("merges overlapping tracks", () => {
    expect(mergeRanges([f(540, 720), f(600, 780)])).toEqual([f(540, 780)]);
  });

  it("merges contiguous bands: 09:00-12:00 and 12:00-18:00 are a single block", () => {


    expect(mergeRanges([f(540, 720), f(720, 1080)])).toEqual([f(540, 1080)]);
  });

  it("DO NOT merge separate lanes — lunch keeps breaking up the day", () => {
    expect(mergeRanges([f(540, 720), f(780, 1080)])).toEqual([f(540, 720), f(780, 1080)]);
  });

  it("swallows the track entirely contained in another", () => {
    expect(mergeRanges([f(540, 1080), f(600, 660)])).toEqual([f(540, 1080)]);
  });

  it("order, so the registration order does not change the result", () => {
    expect(mergeRanges([f(780, 1080), f(540, 720)])).toEqual(mergeRanges([f(540, 720), f(780, 1080)]));
  });

  it("discards degenerate range instead of issuing impossible time", () => {
    expect(mergeRanges([f(600, 600), f(720, 700)])).toEqual([]);
  });

  it("three stripes in a chain become one", () => {
    expect(mergeRanges([f(540, 660), f(600, 780), f(760, 900)])).toEqual([f(540, 900)]);
  });
});
