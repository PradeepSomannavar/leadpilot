import { describe, expect, it } from "vitest";

import { pendingReminderOffsets } from "@/app/api/v1/cron/agenda-reminder/route";

const d = (iso: string) => new Date(iso);

interface TestRow {
  comeca: string;
  criadoEm?: string | null;
  remarcadoEm?: string | null;
  principal: number;
  extras?: number[] | null;
}

function scan(
  state: { enviados: number[] | null; enviadoEm?: string | null },
  row: TestRow,
  now: string,
): number[] {
  const pending = pendingReminderOffsets({
    agora: d(now),
    comeca: d(row.comeca),
    principal: row.principal,
    extras: row.extras ?? null,
    jaEnviados: state.enviados,
    criadoEm: row.criadoEm ? d(row.criadoEm) : null,
    remarcadoEm: row.remarcadoEm ? d(row.remarcadoEm) : null,
    enviadoEm: state.enviadoEm ? d(state.enviadoEm) : null,
  });
  state.enviados = [...new Set([...(state.enviados ?? []), ...pending])];
  if (pending.length > 0) state.enviadoEm = now;
  return pending;
}

describe("the previous-day reminder (1440 min) and booking (#2223)", () => {
  it("booked at 18:30 for 16:00 the next day (21h30 notice): does NOT send on the first scan", () => {
    const state = { enviados: null as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-03T18:30:00.000Z",
      principal: 60,
      extras: [1440],
    };
    expect(scan(state, row, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(scan({ enviados: null }, { ...row, principal: 1440, extras: null }, "2026-10-03T18:35:00.000Z")).toEqual([]);
  });

  it("a 21:30 start booked at 18:35: neither the 18:35 nor 18:40 scan sends the previous-day reminder", () => {
    const state = { enviados: null as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-03T21:30:00.000Z",
      criadoEm: "2026-10-03T18:35:00.000Z",
      principal: 60,
      extras: [1440],
    };
    expect(scan(state, row, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(scan(state, row, "2026-10-03T18:40:00.000Z")).toEqual([]);
    expect(state.enviados).toEqual([]);
  });

  it("two scans produce ONE delivery — the legitimate step does not repeat", () => {
    const state = { enviados: null as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-02T08:00:00.000Z",
      principal: 60,
      extras: [1440],
    };
    const outputs = [
      ...scan(state, row, "2026-10-03T16:05:00.000Z"),
      ...scan(state, row, "2026-10-03T16:10:00.000Z"),
    ];
    expect(outputs).toEqual([1440]);
  });

  it("the 60-minute offset control still sends exactly once", () => {
    const state = { enviados: [1440] as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-02T08:00:00.000Z",
      principal: 60,
      extras: [1440],
    };
    const outputs = [
      ...scan(state, row, "2026-10-04T15:05:00.000Z"),
      ...scan(state, row, "2026-10-04T15:10:00.000Z"),
    ];
    expect(outputs).toEqual([60]);
  });

  it("stopped cron: a step due AFTER booking still sends late", () => {
    const state = { enviados: null as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-02T08:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan(state, row, "2026-10-03T18:00:00.000Z")).toEqual([1440]);
  });

  it("a row without a booking timestamp retains the old behavior", () => {
    const state = { enviados: null as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: null,
      principal: 1440,
      extras: null,
    };
    expect(scan(state, row, "2026-10-03T18:00:00.000Z")).toEqual([1440]);
  });

  it("a booking at the exact reminder-step instant is also discarded", () => {
    const state = { enviados: null as number[] | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-03T16:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan(state, row, "2026-10-03T16:00:30.000Z")).toEqual([]);
  });
});

describe("rescheduling repositions the reference (#2230)", () => {
  it("created 3 days earlier, rescheduled at 18:30 for 16:00 tomorrow: the 18:35 scan does NOT send the previous-day reminder", () => {
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-09-30T18:30:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan({ enviados: null }, row, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(scan({ enviados: null }, row, "2026-10-03T18:40:00.000Z")).toEqual([]);
  });

  it("control: without the new column the SAME row sends — the old reference measured by the issue", () => {
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-09-30T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan({ enviados: null }, row, "2026-10-03T18:35:00.000Z")).toEqual([1440]);
  });

  it("rescheduled to a DISTANT time: the step remains armed and sends at the right time", () => {
    const row: TestRow = {
      comeca: "2026-10-05T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan({ enviados: null }, row, "2026-10-04T15:55:00.000Z")).toEqual([]);
    expect(scan({ enviados: null }, row, "2026-10-04T16:05:00.000Z")).toEqual([1440]);
  });

  it("SHORT-notice rescheduling suppresses the previous-day reminder the original booking would allow", () => {
    const row: TestRow = {
      comeca: "2026-10-03T21:30:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:35:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan({ enviados: null }, row, "2026-10-03T18:36:00.000Z")).toEqual([]);
    expect(scan({ enviados: null }, { ...row, remarcadoEm: null }, "2026-10-03T18:36:00.000Z")).toEqual([
      1440,
    ]);
  });

  it("legitimate cron delays still send after rescheduling before the step's due time", () => {
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-09-28T09:00:00.000Z",
      remarcadoEm: "2026-10-02T11:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan({ enviados: null }, row, "2026-10-03T18:20:00.000Z")).toEqual([1440]);
  });

  it("a never-rescheduled row remains entirely governed by `created_at`", () => {
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-03T16:00:00.000Z",
      remarcadoEm: null,
      principal: 1440,
      extras: null,
    };
    expect(scan({ enviados: null }, row, "2026-10-03T16:00:30.000Z")).toEqual([]);
    expect(
      scan({ enviados: null }, { ...row, criadoEm: "2026-10-03T15:00:00.000Z" }, "2026-10-03T16:05:00.000Z"),
    ).toEqual([1440]);
  });
});

describe("rescheduling farther away rearms the new date's step (#2243)", () => {
  it("the previous-day reminder sends for the old date; moving the meeting gives the new date a reminder", () => {
    const state = { enviados: null as number[] | null, enviadoEm: null as string | null };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan(state, row, "2026-10-03T16:05:00.000Z")).toEqual([1440]);
    expect(state.enviados).toEqual([1440]);
    expect(state.enviadoEm).toBe("2026-10-03T16:05:00.000Z");

    const moved = {
      ...row,
      comeca: "2026-10-11T16:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
    };
    expect(scan(state, moved, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(scan(state, moved, "2026-10-10T15:55:00.000Z")).toEqual([]);
    expect(scan(state, moved, "2026-10-10T16:05:00.000Z")).toEqual([1440]);
    expect(scan(state, moved, "2026-10-10T16:10:00.000Z")).toEqual([]);
  });

  it("control: without the timestamp instant the SAME rescheduling never gets a reminder — the defect", () => {
    const state = { enviados: [1440] as number[] | null, enviadoEm: null as string | null };
    const moved: TestRow = {
      comeca: "2026-10-11T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan(state, moved, "2026-10-10T16:05:00.000Z")).toEqual([]);
    expect(scan(state, moved, "2026-10-10T16:10:00.000Z")).toEqual([]);
  });

  it("without rescheduling the timestamp rearms nothing — an already-sent occasion does not repeat", () => {
    const state = { enviados: [1440] as number[] | null, enviadoEm: "2026-10-03T16:05:00.000Z" };
    const row: TestRow = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan(state, row, "2026-10-03T16:10:00.000Z")).toEqual([]);
    expect(scan(state, row, "2026-10-04T15:55:00.000Z")).toEqual([]);
  });

  it("the new date's ALREADY-sent previous-day reminder remains suppressed — timestamp is after target", () => {
    const state = { enviados: [1440] as number[] | null, enviadoEm: "2026-10-10T16:05:00.000Z" };
    const moved: TestRow = {
      comeca: "2026-10-11T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(scan(state, moved, "2026-10-10T16:10:00.000Z")).toEqual([]);
  });

  it("multiple steps: only the step with a new target after the timestamp rearms; pending follows normal rules", () => {
    const state = { enviados: [1440] as number[] | null, enviadoEm: "2026-10-03T16:05:00.000Z" };
    const moved: TestRow = {
      comeca: "2026-10-11T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 60,
      extras: [1440],
    };
    expect(scan(state, moved, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(scan(state, moved, "2026-10-10T16:05:00.000Z")).toEqual([1440]);
    expect(scan(state, moved, "2026-10-11T15:05:00.000Z")).toEqual([60]);
    expect(scan(state, moved, "2026-10-11T15:10:00.000Z")).toEqual([]);
  });
});


describe("other rearming boundaries (#2243, #2249 triage)", () => {
  const base: TestRow = {
    comeca: "2026-10-04T16:00:00.000Z",
    criadoEm: "2026-10-01T10:00:00.000Z",
    principal: 1440,
    extras: null,
  };
  const eve = () => {
    const state = { enviados: null as number[] | null, enviadoEm: null as string | null };
    expect(scan(state, base, "2026-10-03T16:05:00.000Z")).toEqual([1440]);
    return state;
  };

  it("a legacy row (rescheduled before 0536, starts_at_marked_at NULL) does not rearm — same as main", () => {
    const state = eve();
    const legacy = { ...base, comeca: "2026-10-06T08:00:00.000Z" };
    expect(scan(state, legacy, "2026-10-05T09:05:00.000Z")).toEqual([]);
  });

  it("a 0254 backfill list with its primary step later reduced does not rearm — same as main", () => {
    const state = { enviados: [60] as number[] | null, enviadoEm: "2026-10-03T16:05:00.000Z" };
    const row = { ...base, principal: 60 };
    expect(scan(state, row, "2026-10-04T15:05:00.000Z")).toEqual([]);
  });

  it("moving 30 min after the previous-day reminder does NOT produce a second one", () => {
    const state = eve();
    const halfHour = { ...base, comeca: "2026-10-04T16:30:00.000Z", remarcadoEm: "2026-10-03T16:20:00.000Z" };
    expect(scan(state, halfHour, "2026-10-03T16:35:00.000Z")).toEqual([]);
    expect(scan(state, halfHour, "2026-10-04T16:00:00.000Z")).toEqual([]);
  });

  it("the same time tomorrow produces the new date's previous-day reminder — delivery occurs minutes AFTER target", () => {
    const state = eve();
    const tomorrow = { ...base, comeca: "2026-10-05T16:00:00.000Z", remarcadoEm: "2026-10-03T18:00:00.000Z" };
    expect(scan(state, tomorrow, "2026-10-04T16:05:00.000Z")).toEqual([1440]);
    expect(scan(state, tomorrow, "2026-10-04T16:10:00.000Z")).toEqual([]);
  });

  it("moving 3 days produces the new date's previous-day reminder exactly once", () => {
    const state = eve();
    const threeDays = { ...base, comeca: "2026-10-07T16:00:00.000Z", remarcadoEm: "2026-10-03T16:20:00.000Z" };
    expect(scan(state, threeDays, "2026-10-03T16:35:00.000Z")).toEqual([]);
    expect(scan(state, threeDays, "2026-10-06T16:05:00.000Z")).toEqual([1440]);
    expect(scan(state, threeDays, "2026-10-06T16:10:00.000Z")).toEqual([]);
  });

  it("rearmed but already due at rescheduling remains discarded (#2239, rows with starts_at_marked_at)", () => {
    const state = eve();
    const far = { ...base, comeca: "2026-10-05T17:00:00.000Z", remarcadoEm: "2026-10-04T18:00:00.000Z" };
    expect(scan(state, far, "2026-10-04T18:05:00.000Z")).toEqual([]);
  });

  it("rescheduling twice gives each new date its own previous-day reminder exactly once", () => {
    const state = eve();
    const second = { ...base, comeca: "2026-10-11T16:00:00.000Z", remarcadoEm: "2026-10-03T18:30:00.000Z" };
    expect(scan(state, second, "2026-10-10T16:05:00.000Z")).toEqual([1440]);
    expect(scan(state, second, "2026-10-10T16:10:00.000Z")).toEqual([]);
    const third = { ...base, comeca: "2026-10-18T16:00:00.000Z", remarcadoEm: "2026-10-10T20:00:00.000Z" };
    expect(scan(state, third, "2026-10-10T20:05:00.000Z")).toEqual([]);
    expect(scan(state, third, "2026-10-17T16:05:00.000Z")).toEqual([1440]);
    expect(scan(state, third, "2026-10-17T16:10:00.000Z")).toEqual([]);
  });
});
