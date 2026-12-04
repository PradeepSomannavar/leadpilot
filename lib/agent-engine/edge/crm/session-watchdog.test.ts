import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { GO_LIVE_BODY, GO_LIVE_TITLE, goLiveText } from "../../health/circuit";
import { PACING_DEFAULTS } from "../../pacing/defaults";
import { HELD_JOB_INTERVAL_MS, spaceHeldJobs } from "./session-watchdog";

const iso = (d: Date[]): string[] => d.map((x) => x.toISOString());

describe("espacarRetidos: released follow-ups do not all send at once (doc 109)", () => {
  it("overdue items leave one per interval starting now", () => {
    const now = new Date("2026-10-06T15:00:00Z");
    const dueItems = [
      new Date("2026-10-06T13:00:00Z"),
      new Date("2026-10-06T14:00:00Z"),
      new Date("2026-10-06T14:00:00Z"),
    ];
    expect(iso(spaceHeldJobs(dueItems, now, PACING_DEFAULTS))).toEqual([
      "2026-10-06T15:00:00.000Z",
      "2026-10-06T15:05:00.000Z",
      "2026-10-06T15:10:00.000Z",
    ]);
    expect(HELD_JOB_INTERVAL_MS).toBe(5 * 60_000);
  });

  it("an item outside the send window moves to its opening without piling up", () => {
    const now = new Date("2026-10-07T00:50:00Z");
    const dueItems = [1, 2, 3, 4].map(() => new Date("2026-10-06T20:00:00Z"));
    expect(iso(spaceHeldJobs(dueItems, now, PACING_DEFAULTS))).toEqual([
      "2026-10-07T00:50:00.000Z",
      "2026-10-07T00:55:00.000Z",
      "2026-10-07T10:00:00.000Z",
      "2026-10-07T10:05:00.000Z",
    ]);
  });

  it("items not yet due keep their own time", () => {
    const now = new Date("2026-10-06T15:00:00Z");
    const dueItems = [new Date("2026-10-06T14:00:00Z"), new Date("2026-10-06T18:00:00Z")];
    expect(iso(spaceHeldJobs(dueItems, now, PACING_DEFAULTS))).toEqual([
      "2026-10-06T15:00:00.000Z",
      "2026-10-06T18:00:00.000Z",
    ]);
  });
});

describe("the new-number hold item explains that follow-ups stopped", () => {
  it("explains the pause and release in English", () => {
    expect(GO_LIVE_TITLE).toBe("New number awaiting release (go-live)");
    expect(GO_LIVE_BODY).toContain("Automatic follow-ups from this number are paused until you release it.");
    expect(goLiveText("en")).toEqual({ title: GO_LIVE_TITLE, body: GO_LIVE_BODY });
  });
});
