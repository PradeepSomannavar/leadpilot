import { describe, expect, it } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { isSendWindowOpen } from "@/lib/agent-engine/pacing/engine";
import { windowTimeZone, loadChannelKnobs } from "@/lib/agent-engine/pacing/store";
import { effectiveKnobs } from "@/lib/ai/pacing-knobs";
import { deferUntilWindowOpens } from "@/lib/automation/janela-do-canal";

const NOVE_OF_LISBON = new Date("2026-07-17T08:00:00Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";


const WITHOUT_KNOBS = {
  throttle_ms: null,
  jitter_max_ms: null,
  window_start_hour: null,
  window_end_hour: null,
  allow_sunday: null,
  timezone: null,
  warmup_daily_caps: null,
  number_activated_at: null,
};

describe("the spindle ladder: number → organization → pattern", () => {
  it("the time zone chosen in the number wins", () => {
    expect(windowTimeZone("Asia/Tokyo", "Europe/Lisbon")).toBe("Asia/Tokyo");
  });

  it("no time zone in the number, the organization's value applies", () => {
    expect(windowTimeZone(null, "Europe/Lisbon")).toBe("Europe/Lisbon");
  });

  it("organization zone that Intl refuses falls into default rather than dropping shipping", () => {
    expect(windowTimeZone(null, "Europe/Lisboa")).toBe(PACING_DEFAULTS.timezone);
    expect(windowTimeZone(null, "  ")).toBe(PACING_DEFAULTS.timezone);
    expect(windowTimeZone(undefined, undefined)).toBe(PACING_DEFAULTS.timezone);
  });
});

describe("the engine (agent response and dispatch)", () => {
  it("at 9am in Lisbon the window is open for a Lisbon organization without knobs", async () => {
    const db = { query: async () => ({ rows: [{ ...WITHOUT_KNOBS, org_timezone: "Europe/Lisbon" }] }) };
    const { knobs } = await loadChannelKnobs(db as never, ORG, CHANNEL);
    expect(knobs.timezone).toBe("Europe/Lisbon");
    expect(isSendWindowOpen(NOVE_OF_LISBON, knobs)).toBe(true);
  });

  it("and the São Paulo organization remains closed at the same time — nothing changes for it", async () => {
    const db = { query: async () => ({ rows: [{ ...WITHOUT_KNOBS, org_timezone: "America/Sao_Paulo" }] }) };
    const { knobs } = await loadChannelKnobs(db as never, ORG, CHANNEL);
    expect(isSendWindowOpen(NOVE_OF_LISBON, knobs)).toBe(false);
  });
});

describe("the automation", () => {

  function admin(byTable: Record<string, unknown>) {
    return {
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: byTable[table] ?? null, error: null }),
        };
        return chain;
      },
    } as never;
  }

  it("at 9am in Lisbon sends immediately, without line in channel_knobs", async () => {
    const db = admin({ organizations: { timezone: "Europe/Lisbon" } });
    expect(await deferUntilWindowOpens(db, ORG, CHANNEL, NOVE_OF_LISBON)).toBeNull();
  });
});

describe("the screen (Connections › Send Protection)", () => {
  it("'Use default' announces the time zone in which the engine actually evaluates", () => {
    expect(effectiveKnobs(null, "Europe/Lisbon").timezone).toBe("Europe/Lisbon");
  });
});
