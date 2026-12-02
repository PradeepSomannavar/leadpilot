import { describe, expect, it, vi } from "vitest";

import {
  WARMUP_PULADO,
  idadeEmDias,
  knobsView,
  pacingKnobsUpdateSchema,
  warmupEstaPulado,
  type ChannelKnobsRow,
} from "@/lib/ai/pacing-knobs";

const SESSION = "11111111-1111-4111-8111-111111111111";
const EMPTY: ChannelKnobsRow = {
  throttle_ms: null,
  jitter_max_ms: null,
  window_start_hour: null,
  window_end_hour: null,
  allow_sunday: null,
  timezone: null,
  warmup_daily_caps: null,
  number_activated_at: null,
};

describe("API contract — the missing fields", () => {
  it("accepts the activation date of the number", () => {
    const r = pacingKnobsUpdateSchema.safeParse({
      channel_session_id: SESSION,
      number_activated_at: "2026-04-29T02:15:52.000Z",
    });
    expect(r.success).toBe(true);
  });

  it("refuses the day that didn't start anywhere in the world", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T00:30:00.000Z"));
    const r = pacingKnobsUpdateSchema.safeParse({
      channel_session_id: SESSION,
      number_activated_at: "2026-09-05T12:00:00.000Z",
    });
    vi.useRealTimers();
    expect(r.success).toBe(false);
  });

  it("accept today - the border is warming-accept-today", () => {


    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-04T00:30:00.000Z"));
    const r = pacingKnobsUpdateSchema.safeParse({
      channel_session_id: SESSION,
      number_activated_at: "2026-09-04T12:00:00.000Z",
    });
    vi.useRealTimers();
    expect(r.success).toBe(true);
  });

  it("accepts null — treats the number as newly created again", () => {
    const r = pacingKnobsUpdateSchema.safeParse({
      channel_session_id: SESSION,
      number_activated_at: null,
    });
    expect(r.success).toBe(true);
  });

  it("accepts the decision to skip the warm-up", () => {
    const r = pacingKnobsUpdateSchema.safeParse({ channel_session_id: SESSION, skip_warmup: true });
    expect(r.success).toBe(true);
  });

  it("remains strict: unknown field is rejected", () => {
    const r = pacingKnobsUpdateSchema.safeParse({ channel_session_id: SESSION, inventado: 1 });
    expect(r.success).toBe(false);
  });
});

describe("number age", () => {
  it("counts full days since activation", () => {
    const row = { ...EMPTY, number_activated_at: "2026-04-29T02:00:00.000Z" };
    expect(idadeEmDias(row, new Date("2026-08-06T02:00:00.000Z"))).toBe(99);
  });

  it("no date = age 0 — the engine fails closed, and the view does not invent age", () => {
    expect(idadeEmDias(EMPTY)).toBe(0);
  });

  it("date in the future does not become negative age", () => {
    const row = { ...EMPTY, number_activated_at: "2030-01-01T00:00:00.000Z" };
    expect(idadeEmDias(row, new Date("2026-08-06T00:00:00.000Z"))).toBe(0);
  });
});

describe("knobsView.warmup — the number the screen needed to show", () => {
  it("newly paired number: today's ceiling is the one on the first step, NOT the daily ceiling", () => {
    const today = new Date("2026-08-06T20:00:00.000Z");
    const row = { ...EMPTY, number_activated_at: "2026-08-06T19:00:00.000Z" };
    const v = knobsView(row, today);
    expect(v.warmup.age_days).toBe(0);
    expect(v.warmup.cap_today).toBe(20);
    expect(v.warmup.skipped).toBe(false);
  });

  it("number older than 31 days: no heating ceiling", () => {
    const v = knobsView(
      { ...EMPTY, number_activated_at: "2026-04-29T02:00:00.000Z" },
      new Date("2026-08-06T02:00:00.000Z"),
    );
    expect(v.warmup.cap_today).toBeNull();
  });

  it("skipped heating: homeless even with the number born today", () => {
    const today = new Date("2026-08-06T20:00:00.000Z");
    const row = {
      ...EMPTY,
      number_activated_at: "2026-08-06T19:00:00.000Z",
      warmup_daily_caps: [...WARMUP_PULADO],
    };
    const v = knobsView(row, today);
    expect(v.warmup.age_days).toBe(0);
    expect(v.warmup.skipped).toBe(true);
    expect(v.warmup.cap_today).toBeNull();
  });
});

describe("warmupEstaPulado", () => {
  it("recognizes shape recorded by skip_warmup", () => {
    expect(warmupEstaPulado({ ...EMPTY, warmup_daily_caps: [...WARMUP_PULADO] })).toBe(true);
  });

  it("standard steps are NOT 'skipped'", () => {
    expect(warmupEstaPulado(EMPTY)).toBe(false);
  });

  it("custom steps with ceiling do not count as skipped", () => {
    const row = { ...EMPTY, warmup_daily_caps: [{ minAgeDays: 0, cap: 500 }] };
    expect(warmupEstaPulado(row)).toBe(false);
  });
});
