import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  localDateToday,
  hasDeclaredDayStarted,
  pacingKnobsUpdateSchema,
} from "@/lib/ai/pacing-knobs";

const SESSION = "44444444-4444-4444-8444-444444444444";

const TIMEZONE_OF_OPERADOR = "America/Sao_Paulo";

const TZ_ORIGINAL = process.env.TZ;

beforeEach(() => {


  process.env.TZ = TIMEZONE_OF_OPERADOR;
});

afterEach(() => {
  vi.useRealTimers();
  if (TZ_ORIGINAL === undefined) delete process.env.TZ;
  else process.env.TZ = TZ_ORIGINAL;
});


function clockIn(iso: string): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}


function dayInScreen(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}


function save(day: string) {
  return pacingKnobsUpdateSchema.safeParse({
    channel_session_id: SESSION,
    number_activated_at: new Date(`${day}T12:00:00.000Z`).toISOString(),
  });
}

describe("the border that refused today", () => {
  it("00:30 UTC — today is accepted (it was the first hour of rejection)", () => {
    clockIn("2026-09-04T00:30:00.000Z");

    expect(dayInScreen(new Date(), TIMEZONE_OF_OPERADOR)).toBe("2026-09-03");
    expect(save("2026-09-03").success).toBe(true);


    expect(save("2026-09-04").success).toBe(true);
  });

  it("23:30 UTC — today remains accepted (the opposite end of the day)", () => {
    clockIn("2026-09-03T23:30:00.000Z");
    expect(dayInScreen(new Date(), TIMEZONE_OF_OPERADOR)).toBe("2026-09-03");
    expect(save("2026-09-03").success).toBe(true);
  });

  it("03:30 UTC — 00:30 on the operator's watch, the time at which the refusal began", () => {
    clockIn("2026-09-03T03:30:00.000Z");
    expect(dayInScreen(new Date(), TIMEZONE_OF_OPERADOR)).toBe("2026-09-03");
    expect(save("2026-09-03").success).toBe(true);
  });

  it("none of the 48 half-hours of the day refuses the day that the screen shows", () => {
    const refused: string[] = [];
    for (let h = 0; h < 24; h++) {
      for (const m of [0, 30]) {
        const hh = String(h).padStart(2, "0");
        const mm = String(m).padStart(2, "0");
        clockIn(`2026-09-03T${hh}:${mm}:00.000Z`);
        const day = dayInScreen(new Date(), TIMEZONE_OF_OPERADOR);
        if (!save(day).success) refused.push(`${hh}:${mm} UTC (dia ${day})`);
        vi.useRealTimers();
      }
    }
    expect(refused).toEqual([]);
  });
});

describe("the pair — without it, 'accept all' would satisfy the file above", () => {
  it("the next day, when it didn't start anywhere, remains refused", () => {
    clockIn("2026-09-04T00:30:00.000Z");


    expect(save("2026-09-05").success).toBe(false);
  });

  it("the day after tomorrow remains refused at any time of the day", () => {
    for (const hour of ["00:30", "12:30", "23:30"]) {
      clockIn(`2026-09-03T${hour}:00.000Z`);
      expect(save("2026-09-05").success).toBe(false);
      vi.useRealTimers();
    }
  });

  it("the absurd continues to be refused — that's what the guard exists for", () => {
    clockIn("2026-09-03T23:30:00.000Z");
    expect(save("2030-01-01").success).toBe(false);
  });

  it("the past remains accepted — declaring an old number is the purpose of the field", () => {
    clockIn("2026-09-03T00:30:00.000Z");
    expect(save("2026-09-02").success).toBe(true);
    expect(save("2025-09-03").success).toBe(true);
  });

  it("the rule, with the clock injected: the border is the UTC day of now + 2pm", () => {
    const now = new Date("2026-09-04T00:30:00.000Z");
    expect(hasDeclaredDayStarted("2026-09-04T12:00:00.000Z", now)).toBe(true);
    expect(hasDeclaredDayStarted("2026-09-05T12:00:00.000Z", now)).toBe(false);
  });
});

describe("the field limit cannot offer what the server refuses", () => {
  it("`max` is the LOCAL day — at 10pm in São Paulo it stopped offering tomorrow", () => {
    clockIn("2026-09-04T01:00:00.000Z");
    expect(localDateToday()).toBe("2026-09-03");


    expect(new Date().toISOString().slice(0, 10)).toBe("2026-09-04");
  });

  it("the screen does not recalculate `max` in UTC", () => {
    const sheet = readFileSync(
      join(process.cwd(), "components/connections/AntiBanSheet.tsx"),
      "utf8",
    );
    const maxOfField = /max=\{([^}]*)\}/.exec(sheet)?.[1] ?? "";
    expect(maxOfField, "AntiBanSheet perdeu o `max` do campo de data").not.toBe("");
    expect(
      maxOfField.includes("localDateToday"),
      `o \`max\` do campo voltou a ser calculado fora do fuso local: ${maxOfField}`,
    ).toBe(true);
  });

  it("the day that `max` offers is accepted by the schema at all times of the day", () => {
    const refused: string[] = [];
    for (let h = 0; h < 24; h++) {
      const hh = String(h).padStart(2, "0");
      clockIn(`2026-09-03T${hh}:15:00.000Z`);
      const offered = localDateToday();
      if (!save(offered).success) refused.push(`${hh}:15 UTC (max ${offered})`);
      vi.useRealTimers();
    }
    expect(refused).toEqual([]);
  });
});
