
import { describe, expect, it } from "vitest";

import { computeRiskLevel, computeSlaBucket } from "@/lib/lgpd/balde-de-sla";
import { deadlineCount, distanceToDeadline } from "@/lib/lgpd/contagem-do-prazo";
import {
  computeDueAt,
  deadlineDay,
  daysUntilDeadline,
  daysOverdue,
  deadlineEnd,
  hoursUntilDeadline,
  deadlineInBrazil,
} from "@/lib/lgpd/sla";


const TIMEZONES = ["America/Sao_Paulo", "UTC", "Africa/Luanda"] as const;

const TZ_ORIGINAL = process.env.TZ;

function inTimezone<T>(timezone: string, reading: () => T): T {
  process.env.TZ = timezone;
  try {
    return reading();
  } finally {
    if (TZ_ORIGINAL === undefined) delete process.env.TZ;
    else process.env.TZ = TZ_ORIGINAL;
  }
}


function dayInTimezone(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

const RECEIVED = "2026-09-14T12:00:00.000Z";


const EDGES = {

  vespera: new Date("2026-10-05T00:30:00.000Z"),

  diaDoPrazoAgora: new Date("2026-10-05T12:00:00.000Z"),

  diaSeguinte: new Date("2026-10-06T12:00:00.000Z"),
};

type Reading = {
  dueCalculado: string;
  dia: string;
  rotulo: string;
  atraso: number;
  falta: number;
  fim: string | null;
  horas: number | null;
  balde: string;
  selo: string;
  colunaAdmin: string;
  colunaOrg: { label: string; urgent: boolean };
};

function readingIn(now: Date): Reading {
  const deadline = computeDueAt(new Date(RECEIVED), 15);
  const iso = deadline.toISOString();
  return {
    dueCalculado: iso,
    dia: deadlineDay(deadline) ?? "",
    rotulo: deadlineInBrazil(deadline) ?? "",
    atraso: daysOverdue(deadline, now),
    falta: daysUntilDeadline(deadline, now),
    fim: deadlineEnd(deadline)?.toISOString() ?? null,
    horas: hoursUntilDeadline(deadline, now),
    balde: computeSlaBucket(iso, RECEIVED, now),
    selo: computeRiskLevel(iso, RECEIVED, now),
    colunaAdmin: deadlineCount(iso, "processing", (text) => text, now),
    colunaOrg: distanceToDeadline(iso, (text) => text, now),
  };
}

function threeEdges(): {
  vespera: Reading;
  diaDoPrazoAgora: Reading;
  diaSeguinte: Reading;
} {
  return {
    vespera: readingIn(EDGES.vespera),
    diaDoPrazoAgora: readingIn(EDGES.diaDoPrazoAgora),
    diaSeguinte: readingIn(EDGES.diaSeguinte),
  };
}

describe("the deadline reading does not change with the process zone", () => {
  it("the canary: the process really is in the requested zone, otherwise nothing here proves anything", () => {
    const meiaNightUtc = new Date("2026-10-05T00:00:00.000Z");
    expect(inTimezone("America/Sao_Paulo", () => meiaNightUtc.getHours())).toBe(21);
    expect(inTimezone("UTC", () => meiaNightUtc.getHours())).toBe(0);
    expect(inTimezone("Africa/Luanda", () => meiaNightUtc.getHours())).toBe(1);
  });

  it("the three edges give the SAME value west in UTC and east in UTC", () => {
    const byTimezone = TIMEZONES.map((timezone) => inTimezone(timezone, threeEdges));
    expect(new Set(byTimezone.map((read) => JSON.stringify(read))).size).toBe(1);
  });

  it("and the values are the concrete ones expected (equal to each other is not enough: making the same mistake in all three would pass)", () => {
    const { vespera, diaDoPrazoAgora: dayDeadlineNow, diaSeguinte: dayNext } = inTimezone(
      "America/Sao_Paulo",
      threeEdges,
    );


    expect(vespera.dueCalculado).toBe("2026-10-05T00:00:00.000Z");
    expect(vespera.dia).toBe("2026-10-05");
    expect(vespera.rotulo).toBe("05/10/2026");
    expect(vespera.fim).toBe("2026-10-06T00:00:00.000Z");


    expect(vespera.atraso).toBe(0);
    expect(vespera.falta).toBe(0);
    expect(vespera.horas).toBe(23.5);
    expect(vespera.balde).toBe("critical");
    expect(vespera.selo).toBe("at_risk");
    expect(vespera.colunaAdmin).toBe("23h remaining");
    expect(vespera.colunaOrg).toEqual({ label: "in 23h", urgent: true });


    expect(dayDeadlineNow.atraso).toBe(0);
    expect(dayDeadlineNow.falta).toBe(0);
    expect(dayDeadlineNow.horas).toBe(12);
    expect(dayDeadlineNow.balde).toBe("critical");
    expect(dayDeadlineNow.selo).toBe("at_risk");
    expect(dayDeadlineNow.colunaAdmin).toBe("12h remaining");
    expect(dayDeadlineNow.colunaOrg).toEqual({ label: "in 12h", urgent: true });


    expect(dayNext.atraso).toBe(1);
    expect(dayNext.falta).toBe(-1);
    expect(dayNext.horas).toBe(-12);
    expect(dayNext.balde).toBe("overdue");
    expect(dayNext.selo).toBe("expired");
    expect(dayNext.colunaAdmin).toBe("12h overdue");
    expect(dayNext.colunaOrg).toEqual({ label: "overdue today", urgent: true });
  });
});

describe("the instant is ambiguous by time zone, the column day is not", () => {
  it("west of UTC the instant falls on the previous day; east, on the same day — and the helper returns the same day on both", () => {
    const deadline = computeDueAt(new Date(RECEIVED), 15);


    expect(dayInTimezone(deadline, "America/Sao_Paulo")).toBe("2026-10-04");


    expect(dayInTimezone(deadline, "Africa/Luanda")).toBe("2026-10-05");

    for (const timezone of TIMEZONES) {
      expect(inTimezone(timezone, () => deadlineDay(deadline))).toBe("2026-10-05");
      expect(inTimezone(timezone, () => deadlineInBrazil(deadline))).toBe("05/10/2026");
    }
  });
});
