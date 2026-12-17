import { describe, expect, it } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { decidePacing } from "@/lib/agent-engine/pacing/engine";


const SUNDAY_SALES = new Date("2026-08-23T13:00:00Z");

const SUNDAY_MADRUGADA = new Date("2026-08-23T06:00:00Z");

const TUESDAY_SALES = new Date("2026-07-28T13:00:00Z");

function input(now: Date, over: Partial<typeof PACING_DEFAULTS> = {}) {
  return {
    now,
    knobs: { ...PACING_DEFAULTS, ...over },
    state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
    crmDailyLimit: null,
    banRisk: false,
    rng: () => 0,
  };
}

describe("W-07 — Sunday does not veto by default", () => {
  it("the default is `allowSunday: true` — if someone turns it over, this case falls", () => {
    expect(PACING_DEFAULTS.allowSunday).toBe(true);
  });

  it("Sunday within the time window: PASS", () => {
    expect(decidePacing(input(SUNDAY_SALES)).allow).toBe(true);
  });

  it("control: Tuesday inside the window also passes — the case above did not pass by accident", () => {
    expect(decidePacing(input(TUESDAY_SALES)).allow).toBe(true);
  });

  it("Sunday at dawn: vetoes for HOUR, and the reason does not mention Sunday", () => {
    const d = decidePacing(input(SUNDAY_MADRUGADA));
    expect(d.allow).toBe(false);
    if (d.allow) return;
    expect(d.code).toBe("outside_window");
    expect(d.reason).not.toContain("no Sundays");
  });
});

describe("the knob continues to exist — those who prospect turn it off", () => {
  it("with explicit `allowSunday: false`, commercial Sunday is VEHICTED", () => {
    const d = decidePacing(input(SUNDAY_SALES, { allowSunday: false }));
    expect(d.allow).toBe(false);
    if (d.allow) return;
    expect(d.code).toBe("outside_window");
    expect(d.reason).toContain("no Sunday");
  });

  it("and the next allowed time falls OFF Sunday", () => {
    const d = decidePacing(input(SUNDAY_SALES, { allowSunday: false }));
    if (d.allow) throw new Error("deveria ter vetado");

    expect(d.nextAllowedAt.getUTCDay(), "não pode reagendar para outro domingo").not.toBe(0);
  });
});
