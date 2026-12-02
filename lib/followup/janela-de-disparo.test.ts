import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { decidirAdiamentoPorJanela } from "./janela-de-disparo";


type Tables = Record<string, Record<string, unknown> | null | undefined>;


function admin(tables: Tables, failures: Record<string, string> = {}) {
  const make = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: () => {
        const cause = failures[table];
        if (cause) return Promise.resolve({ data: null, error: { message: cause } });
        const row = tables[table] ?? {};
        return Promise.resolve({ data: Object.keys(row).length === 0 ? null : row, error: null });
      },
    };
    return chain;
  };
  return { from: (t: string) => make(t) } as unknown as SupabaseClient;
}


const KNOBS_8_A_18 = {
  throttle_ms: null,
  jitter_max_ms: 0,
  window_start_hour: 8,
  window_end_hour: 18,
  allow_sunday: true,
  timezone: null,
  warmup_daily_caps: null,
};

const MONDAY_TO_FRIDAY_WINDOW = { send_window: { start: "08:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] } };

const ORG = "org-1";
const CONVERSATION = "conv-1";
const CONTACT = "contact-1";
const ENROLLMENT = "enr-1";

function inputs(overrides: Partial<Tables> = {}): Tables {
  return {
    conversations: { channel_session_id: "sess-1" },
    channel_knobs: KNOBS_8_A_18,
    organizations: { timezone: "America/Sao_Paulo" },
    followup_enrollments: { agent_id: "ag-1" },
    ai_agents: { published_version_id: "v1" },
    ai_agent_versions: { followup: MONDAY_TO_FRIDAY_WINDOW },
    ...overrides,
  };
}

function decide(tablesLocal: Tables, nowISO: string, failuresLocal: Record<string, string> = {}) {
  return decidirAdiamentoPorJanela(admin(tablesLocal, failuresLocal), {
    organizationId: ORG,
    contactId: CONTACT,
    conversationId: CONVERSATION,
    enrollmentId: ENROLLMENT,
    agora: new Date(nowISO),
  });
}

describe("decidirAdiamentoPorJanela", () => {
  it("local 01h with 8h–18h channel defers to channel opening", async () => {


    const deferral = await decide(inputs(), "2026-10-08T04:00:00Z");
    expect(deferral).toEqual({
      until: new Date("2026-10-08T11:00:00Z"),
      reason: "outside_window",
    });
  });

  it("closed channel and range defer until BOTH open", async () => {


    const deferralLocal1 = await decide(inputs(), "2026-10-11T01:00:00Z");
    expect(deferralLocal1).toEqual({
      until: new Date("2026-10-12T11:00:00Z"),
      reason: "followup_send_window",
    });
  });

  it("Friday 19h defers ONCE to Monday 8h, then sends", async () => {
    const deferralLocal2 = await decide(inputs(), "2026-10-09T22:00:00Z");
    expect(deferralLocal2).toEqual({
      until: new Date("2026-10-12T11:00:00Z"),
      reason: "followup_send_window",
    });
    expect(await decide(inputs(), deferralLocal2!.until.toISOString())).toBeNull();
  });

  it("open channel on weekday-only SATURDAY defers to Monday", async () => {


    const deferralLocal3 = await decide(inputs(), "2026-10-10T13:00:00Z");
    expect(deferralLocal3).toEqual({
      until: new Date("2026-10-12T11:00:00Z"),
      reason: "followup_send_window",
    });
  });

  it("INSIDE both windows returns null for immediate sending", async () => {
    // Quinta 10:00 local.
    expect(await decide(inputs(), "2026-10-08T13:00:00Z")).toBeNull();
  });

  it("flow range uses ORGANIZATION time zone, not channel knob zone", async () => {
    const tablesLocal2 = inputs({
      channel_knobs: { ...KNOBS_8_A_18, timezone: "America/New_York" },
    });
    const deferralLocal4 = await decide(tablesLocal2, "2026-10-08T21:00:00Z");
    expect(deferralLocal4).toEqual({
      until: new Date("2026-10-09T12:00:00Z"),
      reason: "outside_window",
    });
  });

  it("conversations WITHOUT channels use only flow range", async () => {
    const deferralLocal5 = await decide(inputs({ conversations: { channel_session_id: null } }), "2026-10-10T13:00:00Z");
    expect(deferralLocal5?.reason).toBe("followup_send_window");
  });

  it("missing channel_knobs still applies default pacing hours 7h–22h", async () => {
    const withoutKnobs = inputs({ channel_knobs: null, ai_agent_versions: { followup: null } });

    expect(await decide(withoutKnobs, "2026-10-08T13:00:00Z")).toBeNull();
    const deferralLocal6 = await decide(withoutKnobs, "2026-10-08T04:00:00Z");
    expect(deferralLocal6?.reason).toBe("outside_window");
    expect(deferralLocal6!.until.getTime()).toBeGreaterThanOrEqual(Date.parse("2026-10-08T10:00:00Z"));
    expect(deferralLocal6!.until.getTime()).toBeLessThan(Date.parse("2026-10-08T10:00:02Z"));
  });

  it("legacy agentless enrollments use channel-only windows", async () => {
    const deferralLocal7 = await decide(inputs({ followup_enrollments: { agent_id: null } }), "2026-10-10T13:00:00Z");
    expect(deferralLocal7).toBeNull(); // sábado 10h: canal aberto, sem faixa para consultar
  });

  it("legacy unpublished agents use channel-only windows", async () => {
    const deferralLocal8 = await decide(inputs({ ai_agents: { published_version_id: null } }), "2026-10-10T13:00:00Z");
    expect(deferralLocal8).toBeNull();
  });

  it("malformed ranges are ignored without silencing", async () => {


    const deferralLocal9 = await decide(
      inputs({ ai_agent_versions: { followup: { send_window: { start: "25:00", end: "09:00", weekdays: [1] } } } }),
      "2026-10-08T04:00:00Z",
    );
    expect(deferralLocal9?.reason).toBe("outside_window"); // o canal ainda segura
  });

  it("range-read errors PROPAGATE fail-closed for job retries", async () => {
    await expect(
      decide(inputs(), "2026-10-08T13:00:00Z", { ai_agent_versions: "db down" }),
    ).rejects.toThrow("db down");
  });
});
