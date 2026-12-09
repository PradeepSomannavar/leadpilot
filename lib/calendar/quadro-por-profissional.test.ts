import { describe, expect, it } from "vitest";

import {
  boardColumns,
  availableSlotsByColumn,
  minuteOfDay,
  positionOnTimeline,
  isBoardAvailable,
} from "./quadro-por-profissional";

const TIMEZONE = "America/Sao_Paulo";
const DAY = "2026-09-16";

describe("board availability", () => {
  it("only with two or more professionals with calendars (doc 307)", () => {
    expect([0, 1, 2, 5].map(isBoardAvailable)).toEqual([false, false, true, true]);
  });
});

describe("board columns", () => {
  it("covers from the first hour to the END of the last at the requested step", () => {
    const columns = boardColumns(8, 9, 30);
    expect(columns.map((c) => c.rotulo)).toEqual(["08:00", "08:30", "09:00", "09:30"]);
    expect(columns.map((c) => c.cheia)).toEqual([true, false, true, false]);
  });

  it("width changes with the step — 15 min gives twice as many columns as 30", () => {
    expect(boardColumns(7, 21, 15)).toHaveLength(boardColumns(7, 21, 30).length * 2);
    expect(boardColumns(7, 21, 60)).toHaveLength(15);
  });
});

describe("minute within the day", () => {
  it("reads wall-clock time in the calendar timezone, not UTC", () => {
    expect(minuteOfDay(new Date("2026-09-16T08:30:00-03:00"), DAY, TIMEZONE)).toBe(8 * 60 + 30);
  });

  it("clamps before the day to 0 and after the day to 1440", () => {
    expect(minuteOfDay(new Date("2026-09-15T23:00:00-03:00"), DAY, TIMEZONE)).toBe(0);
    expect(minuteOfDay(new Date("2026-09-17T01:00:00-03:00"), DAY, TIMEZONE)).toBe(24 * 60);
  });
});

describe("position within a row", () => {
  const columns = boardColumns(8, 11, 30);

  const piece = (item: string, from: string, until: string) => ({
    item,
    comeca: `${DAY}T${from}:00-03:00`,
    termina: `${DAY}T${until}:00-03:00`,
  });

  it("starts in the time column and occupies columns for the duration", () => {
    const { posicoes: positions, faixas: ranges } = positionOnTimeline(
      [piece("revisao", "09:00", "10:30")],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(ranges).toBe(1);
    expect(positions).toEqual([{ item: "revisao", coluna: 2, colunas: 3, faixa: 0 }]);
  });

  it("stacks overlaps in separate lanes — both cars at 08:00 appear", () => {
    const { posicoes: positions, faixas: ranges } = positionOnTimeline(
      [piece("carro-1", "08:00", "08:30"), piece("carro-2", "08:00", "09:00"), piece("carro-3", "09:00", "09:30")],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(ranges).toBe(2);
    const byItem = Object.fromEntries(positions.map((p) => [p.item, p]));
    expect(byItem["carro-1"]!.faixa).not.toBe(byItem["carro-2"]!.faixa);
    expect(byItem["carro-3"]!.faixa).toBe(0);
  });

  it("clips at window edges and discards entries entirely outside", () => {
    const { posicoes: positions } = positionOnTimeline(
      [piece("cedo", "07:00", "08:30"), piece("noite", "19:00", "20:00")],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(positions).toEqual([{ item: "cedo", coluna: 0, colunas: 1, faixa: 0 }]);
  });

  it("a 10-minute appointment does not disappear: occupies at least one column", () => {
    const { posicoes: positions } = positionOnTimeline([piece("rapido", "10:10", "10:20")], columns, 30, DAY, TIMEZONE);
    expect(positions).toEqual([{ item: "rapido", coluna: 4, colunas: 1, faixa: 0 }]);
  });

  it("another day's appointment does not enter this day's row", () => {
    const { posicoes: positions } = positionOnTimeline(
      [{ item: "ontem", comeca: "2026-09-15T09:00:00-03:00", termina: "2026-09-15T10:00:00-03:00" }],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(positions).toEqual([]);
  });
});

describe("available slots by column", () => {
  const columns = boardColumns(8, 9, 30); // 08:00 08:30 09:00 09:30

  it("places each engine time in its starting column with its time label", () => {
    const offer = availableSlotsByColumn(
      [
        { instante: "2026-09-16T08:45:00-03:00", rotulo: "08:45" },
        { instante: "2026-09-16T09:30:00-03:00", rotulo: "09:30" },
      ],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(offer.map((o) => o?.rotulo ?? null)).toEqual([null, "08:45", null, "09:30"]);
  });

  it("with two times in one column, offers the earlier one", () => {
    const offer = availableSlotsByColumn(
      [
        { instante: "2026-09-16T08:15:00-03:00", rotulo: "08:15" },
        { instante: "2026-09-16T08:00:00-03:00", rotulo: "08:00" },
      ],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(offer[0]?.rotulo).toBe("08:00");
  });

  it("ignores times on another day or outside the window — the board does not offer what it cannot draw", () => {
    const offer = availableSlotsByColumn(
      [
        { instante: "2026-09-17T08:00:00-03:00", rotulo: "08:00" },
        { instante: "2026-09-16T14:00:00-03:00", rotulo: "14:00" },
      ],
      columns,
      30,
      DAY,
      TIMEZONE,
    );
    expect(offer.every((o) => o === null)).toBe(true);
  });
});
