import { describe, expect, it } from "vitest";

import { SNAPSHOT_STALE_AFTER_MS, isHostSnapshotStale } from "./snapshot";

describe("Old host snapshot — snapshot age (#3488)", () => {
  const NOW = new Date("2026-10-26T19:00:00.000Z");
  const hasMinutes = (min: number) => new Date(NOW.getTime() - min * 60 * 1000).toISOString();

  it("A normal 5-minute agent heartbeat means a fresh snapshot", () => {
    expect(isHostSnapshotStale(hasMinutes(5), NOW)).toBe(false);
  });

  it("Update maintenance with about 10 minutes without writes remains fresh without unknown flicker", () => {
    expect(isHostSnapshotStale(hasMinutes(10), NOW)).toBe(false);
  });

  it("Exactly at the limit remains fresh; only older-than is stale", () => {
    expect(isHostSnapshotStale(new Date(NOW.getTime() - SNAPSHOT_STALE_AFTER_MS).toISOString(), NOW)).toBe(false);
  });

  it("One millisecond past the limit is stale", () => {
    expect(
      isHostSnapshotStale(new Date(NOW.getTime() - SNAPSHOT_STALE_AFTER_MS - 1).toISOString(), NOW),
    ).toBe(true);
  });

  it("⭐ Issue case: 4h15 silence with v1.90.0 published meanwhile means stale", () => {
    expect(isHostSnapshotStale("2026-10-26T14:45:02.000Z", new Date("2026-10-26T19:00:00.000Z"))).toBe(true);
  });

  it("24h silence is also stale independently of agent_online", () => {
    expect(isHostSnapshotStale(hasMinutes(25 * 60), NOW)).toBe(true);
  });

  it("No host report, null/missing/invalid date means stale without claims", () => {
    expect(isHostSnapshotStale(null, NOW)).toBe(true);
    expect(isHostSnapshotStale(undefined, NOW)).toBe(true);
    expect(isHostSnapshotStale("", NOW)).toBe(true);
    expect(isHostSnapshotStale("não é uma data", NOW)).toBe(true);
  });

  it("The limit allows normal 5-minute beats while staying well below the old 24h fallback", () => {
    expect(SNAPSHOT_STALE_AFTER_MS).toBeGreaterThan(5 * 60 * 1000);
    expect(SNAPSHOT_STALE_AFTER_MS).toBeLessThan(24 * 60 * 60 * 1000);
    expect(SNAPSHOT_STALE_AFTER_MS).toBe(30 * 60 * 1000);
  });
});
