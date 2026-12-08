import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const INGEST = readFileSync("lib/waha/ingest.ts", "utf8");

describe("the webhook time, at the call points", () => {
  it("no ingest point multiplies the raw timestamp by 1000", () => {
    const remained = INGEST.split("\n")
      .map((row, i) => [i + 1, row] as const)
      .filter(([, row]) => /new Date\(\s*p\.timestamp\s*\*\s*1000\s*\)/.test(row))
      .map(([n]) => `linha ${n}`);
    expect(remained, "ponto do ingest ainda calcula o horário na mão").toEqual([]);
  });

  it("the four places that record the time use `dataDoTimestamp`", () => {
    const calls = INGEST.match(/dateFromTimestamp\(p\.timestamp, now\)/g) ?? [];
    expect(calls.length, "faltou um ponto de chamada de dataDoTimestamp").toBe(4);
  });

  it("the instrument sees the file it says it sees (vacuity guard)", () => {


    expect(INGEST).toContain("export function dateFromTimestamp");
    expect(INGEST.length).toBeGreaterThan(10_000);
  });
});
