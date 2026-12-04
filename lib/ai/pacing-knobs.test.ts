import { describe, expect, it } from "vitest";

import { KNOB_BOUNDS, PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import {
  effectiveKnobs,
  pacingKnobsUpdateSchema,
  windowIsValid,
  knobsView,
} from "./pacing-knobs";

const SESSION = "aaaaaaaa-0000-4000-8000-000000000001";

describe("pacing-knobs — validation with KNOB_BOUNDS (numbers never originate here)", () => {
  it("accepts valid updates and rejects values beyond engine bounds", () => {
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        throttle_ms: KNOB_BOUNDS.intervalMaxMs,
        window_start_hour: KNOB_BOUNDS.hourLastStart,
        window_end_hour: KNOB_BOUNDS.hourEnd,
      }).success,
    ).toBe(true);
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        throttle_ms: KNOB_BOUNDS.intervalMaxMs + 1,
      }).success,
    ).toBe(false);
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        window_start_hour: KNOB_BOUNDS.hourLastStart + 1,
      }).success,
    ).toBe(false);
  });

  it("validates IANA timezone and rejects unknown fields (strict)", () => {
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        timezone: "America/Sao_Paulo",
      }).success,
    ).toBe(true);
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        timezone: "Marte/Cratera",
      }).success,
    ).toBe(false);
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        warmup_daily_caps: [],
      }).success,
    ).toBe(false);
  });

  it("daily cap: rejects 0 (disabling is explicit) and null", () => {
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        daily_message_limit: 0,
      }).success,
    ).toBe(false);
    expect(
      pacingKnobsUpdateSchema.safeParse({
        channel_session_id: SESSION,
        daily_message_limit: 300,
      }).success,
    ).toBe(true);
  });

  it("effectiveKnobs: NULL uses the conservative default; override wins", () => {
    expect(effectiveKnobs(null)).toEqual(PACING_DEFAULTS);
    const eff = effectiveKnobs({
      throttle_ms: 5000,
      jitter_max_ms: null,
      window_start_hour: 9,
      window_end_hour: null,
      allow_sunday: null,
      timezone: null,
      warmup_daily_caps: null,
    });
    expect(eff.throttleMs).toBe(5000);
    expect(eff.jitterMaxMs).toBe(PACING_DEFAULTS.jitterMaxMs);
    expect(eff.windowStartHour).toBe(9);
    expect(eff.windowEndHour).toBe(PACING_DEFAULTS.windowEndHour);
  });

  it("invalid warmup jsonb uses defaults (same engine fail-closed read)", () => {
    const eff = effectiveKnobs({
      throttle_ms: null,
      jitter_max_ms: null,
      window_start_hour: null,
      window_end_hour: null,
      allow_sunday: null,
      timezone: null,
      warmup_daily_caps: [{ errado: true }],
    });
    expect(eff.warmupDailyCaps).toEqual(PACING_DEFAULTS.warmupDailyCaps);
  });

  it("resulting window requires start < end", () => {
    expect(windowIsValid(7, 22)).toBe(true);
    expect(windowIsValid(22, 7)).toBe(false);
    expect(windowIsValid(8, 8)).toBe(false);
  });

  it("prospeccao_dias (0642): list 1..7 of 0..6; rejects empty, out-of-range and strings", () => {
    const days = (prospecting_days: unknown) =>
      pacingKnobsUpdateSchema.safeParse({ channel_session_id: SESSION, prospeccao_dias: prospecting_days });
    expect(days([1, 2, 3, 4, 5]).success).toBe(true);
    expect(days([0]).success).toBe(true);
    expect(days([0, 1, 2, 3, 4, 5, 6]).success).toBe(true);
    expect(days([]).success).toBe(false);
    expect(days([7]).success).toBe(false);
    expect(days([-1]).success).toBe(false);
    expect(days([1.5]).success).toBe(false);
    expect(days("seg-sex").success).toBe(false);
    expect(days([0, 1, 2, 3, 4, 5, 6, 0]).success).toBe(false);

    expect(
      pacingKnobsUpdateSchema.safeParse({ channel_session_id: SESSION }).success,
    ).toBe(true);
  });

  it("effectiveKnobs: absent prospeccao_dias means all days; override wins", () => {
    expect(effectiveKnobs(null).prospeccaoDias).toEqual(PACING_DEFAULTS.prospeccaoDias);
    const eff = effectiveKnobs({
      throttle_ms: null,
      jitter_max_ms: null,
      window_start_hour: null,
      window_end_hour: null,
      allow_sunday: null,
      timezone: null,
      warmup_daily_caps: null,
      prospeccao_dias: [1, 3, 5],
    });
    expect(eff.prospeccaoDias).toEqual([1, 3, 5]);
    const invalid = effectiveKnobs({
      throttle_ms: null,
      jitter_max_ms: null,
      window_start_hour: null,
      window_end_hour: null,
      allow_sunday: null,
      timezone: null,
      warmup_daily_caps: null,
      prospeccao_dias: [],
    });
    expect(invalid.prospeccaoDias).toEqual(PACING_DEFAULTS.prospeccaoDias);
  });

  it("knobsView exposes defaults and bounds so the screen does not hardcode numbers", () => {
    const view = knobsView(null);
    expect(view.defaults).toEqual(PACING_DEFAULTS);
    expect(view.bounds.intervalMaxMs).toBe(KNOB_BOUNDS.intervalMaxMs);
    expect(view.bounds.daily_limit.min).toBe(1);
    expect(view.overrides).toBeNull();
  });
});
