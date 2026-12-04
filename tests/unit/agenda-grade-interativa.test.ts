import { describe, expect, it } from "vitest";

import { instanteDe } from "@/lib/agenda/fuso";

import {
  PASSO_DA_CELULA_MIN,
  alvoDoArraste,
  celulaQueContem,
  horarioNaCelula,
  minutoSobY,
  publicadoVizinho,
  razaoDoBloco,
  type HorarioPublicado,
} from "@/lib/agenda/grade-interativa";


const DAY = "2026-08-26";

const TIMEZONE = "America/Sao_Paulo";

function published(hhmm: string): HorarioPublicado {
  const [h, m] = hhmm.split(":").map(Number);
  const [year, month, day] = DAY.split("-").map(Number);
  const instante = instanteDe(
    { ano: year!, mes: month!, dia: day!, hora: h, minuto: m },
    TIMEZONE,
  );
  return { instante: instante.toISOString(), rotulo: hhmm };
}


function minute(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
}

describe("horarioNaCelula — the cell offers, never invents", () => {
  const publishedLocal = [published("09:00"), published("09:20"), published("09:40"), published("14:00")];

  it("returns the time starting at the beginning of the cell", () => {
    expect(horarioNaCelula(publishedLocal, minute("09:00"), TIMEZONE)?.rotulo).toBe("09:00");
  });

  it("returns the EARLIEST when two published fall into the same cell", () => {
    expect(horarioNaCelula(publishedLocal, minute("09:00"), TIMEZONE)?.rotulo).toBe("09:00");
    expect(horarioNaCelula(publishedLocal, minute("09:30"), TIMEZONE)?.rotulo).toBe("09:40");
  });

  it("DOES NOT offer the time that starts exactly at the end of the cell", () => {
    const only0930 = [published("09:30")];
    expect(horarioNaCelula(only0930, minute("09:00"), TIMEZONE)).toBeNull();
    expect(horarioNaCelula(only0930, minute("09:30"), TIMEZONE)?.rotulo).toBe("09:30");
  });

  it("returns null where availability has not published anything", () => {
    expect(horarioNaCelula(publishedLocal, minute("11:00"), TIMEZONE)).toBeNull();
    expect(horarioNaCelula([], minute("09:00"), TIMEZONE)).toBeNull();
  });
});

describe("targetOfDrag — drop near snaps, drop far refuses", () => {
  const publishedLocal = [published("09:00"), published("10:00"), published("15:00")];

  it("fits the nearest published within tolerance", () => {
    expect(alvoDoArraste(publishedLocal, minute("09:14"), TIMEZONE)?.rotulo).toBe("09:00");
    expect(alvoDoArraste(publishedLocal, minute("09:50"), TIMEZONE)?.rotulo).toBe("10:00");
  });

  it("REFUSE when nothing published is within tolerance", () => {


    expect(alvoDoArraste(publishedLocal, minute("03:00"), TIMEZONE)).toBeNull();
    expect(alvoDoArraste(publishedLocal, minute("12:00"), TIMEZONE)).toBeNull();
  });

  it("tie resolves to the earliest", () => {
    expect(alvoDoArraste(publishedLocal, minute("09:30"), TIMEZONE)?.rotulo).toBe("09:00");
  });

  it("empty list has no target — not even the closest thing to anything", () => {
    expect(alvoDoArraste([], minute("09:00"), TIMEZONE)).toBeNull();
  });
});

describe("publishedNeighbor — the keyboard arrow jumps from space to space", () => {
  const publishedLocal = [published("09:00"), published("10:00"), published("15:00")];

  it("returns the next spot forward, not the one already under the card", () => {
    expect(publicadoVizinho(publishedLocal, minute("09:00"), 1, TIMEZONE)?.rotulo).toBe("10:00");
    expect(publicadoVizinho(publishedLocal, minute("10:00"), -1, TIMEZONE)?.rotulo).toBe("09:00");
  });

  it("one minute without a vacancy, take the closest one in the requested direction", () => {
    expect(publicadoVizinho(publishedLocal, minute("09:30"), 1, TIMEZONE)?.rotulo).toBe("10:00");
    expect(publicadoVizinho(publishedLocal, minute("09:30"), -1, TIMEZONE)?.rotulo).toBe("09:00");
  });

  it("returns null at the end — the caller decides what to do without a vacancy ahead", () => {
    expect(publicadoVizinho(publishedLocal, minute("15:00"), 1, TIMEZONE)).toBeNull();
    expect(publicadoVizinho(publishedLocal, minute("09:00"), -1, TIMEZONE)).toBeNull();
    expect(publicadoVizinho([], minute("09:00"), 1, TIMEZONE)).toBeNull();
  });
});

describe("razaoDoBloco — the sentence comes from the same entry that deletes the block", () => {
  const base = { motivo: null, ocupado: false, passado: false } as const;

  it("past conquers all: there is nothing to mark behind", () => {
    expect(razaoDoBloco({ ...base, passado: true, ocupado: true, motivo: "sem-jornada" })).toBe(
      "this time has already passed",
    );
  });

  it("occupied is more informative than 'no vacancy', and wins", () => {
    expect(razaoDoBloco({ ...base, ocupado: true })).toBe("there's already an appointment at this time");
  });

  it("distinguishes unpublished journey from broken query from no vacancy", () => {


    expect(razaoDoBloco({ ...base, motivo: "sem-jornada" })).toBe(
      "you haven't published your hours yet",
    );
    expect(razaoDoBloco({ ...base, motivo: "erro" })).toBe("I couldn't load the time slots");
    expect(razaoDoBloco({ ...base, motivo: "sem-vaga" })).toBe(
      "outside the hours you published",
    );
  });

  it("for no reason at all, the phrase still says something — it never falls flat", () => {


    expect(razaoDoBloco(base)).not.toBe("");
  });
});

describe("the pixel ruler — the same translation for dragging and testing", () => {
  it("convert Y to minute of day with grid window", () => {

    expect(minutoSobY({ y: 0, alturaDaHoraPx: 48, primeiraHora: 7 })).toBe(minute("07:00"));
    expect(minutoSobY({ y: 24, alturaDaHoraPx: 48, primeiraHora: 7 })).toBe(minute("07:30"));
    expect(minutoSobY({ y: 48 * 7, alturaDaHoraPx: 48, primeiraHora: 7 })).toBe(minute("14:00"));
  });

  it("the cell that contains a broken minute is the half hour cell below it", () => {
    expect(celulaQueContem(minute("09:29"))).toBe(minute("09:00"));
    expect(celulaQueContem(minute("09:30"))).toBe(minute("09:30"));
    expect(PASSO_DA_CELULA_MIN).toBe(30);
  });
});
