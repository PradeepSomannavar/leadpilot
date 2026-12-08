import { describe, it, expect, vi } from "vitest";

import { channelKnobs, deferUntilWindowOpens } from "@/lib/automation/janela-do-canal";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";


function admin(response: { data: unknown; error: { message: string } | null }) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => response,
  };
  return { from: () => chain } as never;
}

const WITHOUT_ROW = admin({ data: null, error: null });
const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

describe("uses the TENANT timezone, not the executor's clock", () => {
  const INSTANT = new Date("2026-07-17T09:00:00Z");

  it("06:00 in São Paulo → closed (postpone)", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: null,
              window_end_hour: null, allow_sunday: null,
              timezone: "America/Sao_Paulo", warmup_daily_caps: null },
      error: null,
    });
    expect(await deferUntilWindowOpens(knobs, ORG, CHANNEL, INSTANT)).not.toBeNull();
  });

  it("18:00 in Tokyo at the SAME instant → open (send)", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: null,
              window_end_hour: null, allow_sunday: null,
              timezone: "Asia/Tokyo", warmup_daily_caps: null },
      error: null,
    });
    expect(await deferUntilWindowOpens(knobs, ORG, CHANNEL, INSTANT)).toBeNull();
  });
});

describe("the two Brasília times misinterpreted by the old rule", () => {
  it("19:30 in Brasília sends — previously held until 04:00", async () => {
    expect(await deferUntilWindowOpens(WITHOUT_ROW, ORG, CHANNEL, new Date("2026-07-17T22:30:00Z")))
      .toBeNull();
  });



  it("05:00 in Brasília postpones — previously sent before dawn", async () => {
    const when = await deferUntilWindowOpens(WITHOUT_ROW, ORG, CHANNEL, new Date("2026-07-17T08:00:00Z"));
    expect(when).not.toBeNull();

    const opening = Date.parse("2026-07-17T10:00:00.000Z");
    const t = Date.parse(when as string);
    expect(t).toBeGreaterThanOrEqual(opening);
    expect(t).toBeLessThanOrEqual(opening + PACING_DEFAULTS.jitterMaxMs);
  });
});

describe("the Connections screen configuration takes effect", () => {
  it("a restricted 09:00–18:00 window closes at 08:00 in Brasília", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: 9,
              window_end_hour: 18, allow_sunday: null,
              timezone: "America/Sao_Paulo", warmup_daily_caps: null },
      error: null,
    });

    expect(await deferUntilWindowOpens(knobs, ORG, CHANNEL, new Date("2026-07-17T11:00:00Z")))
      .not.toBeNull();
  });

  it("disabling Sunday postpones Sunday sends", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: null,
              window_end_hour: null, allow_sunday: false,
              timezone: "America/Sao_Paulo", warmup_daily_caps: null },
      error: null,
    });

    expect(await deferUntilWindowOpens(knobs, ORG, CHANNEL, new Date("2026-07-19T15:00:00Z")))
      .not.toBeNull();
  });
});

describe("users who never opened Connections", () => {
  it("no channel_knobs row receives pacing defaults", async () => {
    expect(await channelKnobs(WITHOUT_ROW, ORG, CHANNEL)).toEqual(PACING_DEFAULTS);
  });

  it("read errors fail OPEN with defaults, without going silent", async () => {
    const notice = vi.spyOn(await import("@/lib/logger").then((m) => m.logger), "warn")
      .mockImplementation(() => {});
    const broken = admin({ data: null, error: { message: "connection reset" } });

    expect(await channelKnobs(broken, ORG, CHANNEL)).toEqual(PACING_DEFAULTS);


    expect(notice).toHaveBeenCalledOnce();
    notice.mockRestore();
  });
});
