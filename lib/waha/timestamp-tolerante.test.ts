import { describe, expect, it } from "vitest";

import { dataDoTimestamp } from "./ingest";

const NOW = "2026-09-18T12:00:00.000Z";

describe("Timestamp date tolerates seconds, milliseconds and nanoseconds", () => {
  it("Seconds in WAHA format", () => {
    expect(dataDoTimestamp(1789723200, NOW)).toBe("2026-09-18T09:20:00.000Z");
  });

  it("Milliseconds", () => {
    expect(dataDoTimestamp(1789723200000, NOW)).toBe("2026-09-18T09:20:00.000Z");
  });

  it("Nanoseconds do NOT throw the former RangeError", () => {
    expect(() => dataDoTimestamp(1789723200000000000, NOW)).not.toThrow();
    expect(dataDoTimestamp(1789723200000000000, NOW)).toBe("2026-09-18T09:20:00.000Z");
  });

  it("Missing/invalid timestamps fall back to now without throwing", () => {
    expect(dataDoTimestamp(null, NOW)).toBe(NOW);
    expect(dataDoTimestamp(undefined, NOW)).toBe(NOW);
    expect(dataDoTimestamp(0, NOW)).toBe(NOW);
    expect(dataDoTimestamp(-5, NOW)).toBe(NOW);
    expect(dataDoTimestamp(Number.NaN, NOW)).toBe(NOW);
  });
});
