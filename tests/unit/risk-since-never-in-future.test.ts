import { describe, expect, it } from "vitest";

import { classifyRisk } from "@/lib/leads/risk-radar";
import { sinceDoBucket } from "@/lib/leads/risk-since";

const WINDOW = { coldHours: 72, criticalHours: 168 };
const NOW = new Date("2026-09-12T22:00:00Z");
const TOUCHED_AGO_ONE_HOUR = new Date("2026-09-12T21:00:00Z");

describe("since is never born in the future", () => {
  it("⛔ postponement on the agenda, ACTIVE business", () => {
    const r = classifyRisk({
      lastActivityAt: TOUCHED_AGO_ONE_HOUR,
      now: NOW,
      inFlight: false,
      window: WINDOW,
      agenda: { adiar: true },
    } as never);
    expect(r.bucket).toBe("em_voo");
    expect(
      sinceDoBucket(r.bucket, TOUCHED_AGO_ONE_HOUR, WINDOW, NOW).getTime(),
    ).toBeLessThanOrEqual(NOW.getTime());
  });

  it("⛔ presence expired, ACTIVE business", () => {
    const r = classifyRisk({
      lastActivityAt: TOUCHED_AGO_ONE_HOUR,
      now: NOW,
      inFlight: false,
      window: WINDOW,
      agenda: { motivo: "presenca_vencida" },
    } as never);
    expect(r.bucket).toBe("critico");
    expect(
      sinceDoBucket(r.bucket, TOUCHED_AGO_ONE_HOUR, WINDOW, NOW).getTime(),
    ).toBeLessThanOrEqual(NOW.getTime());
  });

  it("⛔ CONTROL: really cold business keeps the CROSSING instant", () => {
    const cold = new Date("2026-09-01T22:00:00Z");
    const since = sinceDoBucket("critico", cold, WINDOW, NOW);
    expect(since.toISOString()).toBe("2026-09-08T22:00:00.000Z");
    expect(since.getTime()).toBeLessThan(NOW.getTime());
  });

  it("CONTROL: `em_dia` remains the last interaction", () => {
    expect(sinceDoBucket("em_dia", TOUCHED_AGO_ONE_HOUR, WINDOW, NOW)).toEqual(
      TOUCHED_AGO_ONE_HOUR,
    );
  });
});
