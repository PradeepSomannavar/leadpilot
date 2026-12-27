import { describe, it, expect } from "vitest";

import {
  classifyRisk,
  compareRisk,
  resolveStageWindow,
  RISK_COLD_HOURS,
  RISK_CRITICAL_HOURS,
} from "@/lib/leads/risk-radar";

const now = new Date("2026-07-24T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);


const GLOBAL = resolveStageWindow(null);

describe("classifyRisk", () => {
  it("fresh demand stays under the radar", () => {
    const r = classifyRisk({ lastActivityAt: hoursAgo(2), now, inFlight: false, window: GLOBAL });
    expect(r.bucket).toBe("em_dia");
    expect(r.onRadar).toBe(false);
  });

  it("cold without follow-up between 24h and 72h is at risk", () => {
    const r = classifyRisk({ lastActivityAt: hoursAgo(30), now, inFlight: false, window: GLOBAL });
    expect(r.bucket).toBe("em_risco");
    expect(r.onRadar).toBe(true);
  });

  it("very cold without follow-up is critical", () => {
    const r = classifyRisk({ lastActivityAt: hoursAgo(100), now, inFlight: false, window: GLOBAL });
    expect(r.bucket).toBe("critico");
  });

  it("cold but with scheduled follow-up is on_flight (system keeps it alive)", () => {
    const r = classifyRisk({ lastActivityAt: hoursAgo(100), now, inFlight: true, window: GLOBAL });
    expect(r.bucket).toBe("em_voo");
    expect(r.onRadar).toBe(true);
  });

  it("window edges", () => {
    expect(classifyRisk({ lastActivityAt: hoursAgo(RISK_COLD_HOURS), now, inFlight: false, window: GLOBAL }).bucket).toBe("em_risco");
    expect(classifyRisk({ lastActivityAt: hoursAgo(RISK_COLD_HOURS - 0.1), now, inFlight: false, window: GLOBAL }).bucket).toBe("em_dia");
    expect(classifyRisk({ lastActivityAt: hoursAgo(RISK_CRITICAL_HOURS), now, inFlight: false, window: GLOBAL }).bucket).toBe("critico");
  });
});

describe("compareRisk", () => {
  it("critical comes before em_risk before em_voo; inside, coldest first", () => {
    const rows = [
      { bucket: "em_voo" as const, hoursSinceActivity: 200 },
      { bucket: "em_risco" as const, hoursSinceActivity: 25 },
      { bucket: "critico" as const, hoursSinceActivity: 80 },
      { bucket: "critico" as const, hoursSinceActivity: 500 },
    ];
    const sorted = [...rows].sort(compareRisk).map((r) => `${r.bucket}:${r.hoursSinceActivity}`);
    expect(sorted).toEqual(["critico:500", "critico:80", "em_risco:25", "em_voo:200"]);
  });
});

describe("resolveStageWindow", () => {
  it("without stage configured falls into global windows", () => {
    expect(resolveStageWindow(null)).toEqual({
      coldHours: RISK_COLD_HOURS,
      criticalHours: RISK_CRITICAL_HOURS,
    });
    expect(resolveStageWindow({ expected_duration_hours: null })).toEqual({
      coldHours: RISK_COLD_HOURS,
      criticalHours: RISK_CRITICAL_HOURS,
    });
  });

  it("the window leaves the stage, maintaining the critical/cold ratio of 3×", () => {
    expect(resolveStageWindow({ expected_duration_hours: 4 })).toEqual({
      coldHours: 4,
      criticalHours: 12,
    });
  });

  it("Invalid duration does not become a zero window (everything would become critical)", () => {
    expect(resolveStageWindow({ expected_duration_hours: 0 }).coldHours).toBe(RISK_COLD_HOURS);
    expect(resolveStageWindow({ expected_duration_hours: -5 }).coldHours).toBe(RISK_COLD_HOURS);
  });

  it("same demand, different stages, different verdict", () => {
    const stopped = { lastActivityAt: hoursAgo(6), now, inFlight: false };

    expect(classifyRisk({ ...stopped, window: resolveStageWindow({ expected_duration_hours: 4 }) }).bucket)
      .toBe("em_risco");

    expect(classifyRisk({ ...stopped, window: resolveStageWindow({ expected_duration_hours: 72 }) }).bucket)
      .toBe("em_dia");
  });
});
