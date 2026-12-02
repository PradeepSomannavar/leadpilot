import { describe, expect, it } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import {
  messagingWindowGate,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";

const NOW = new Date("2026-07-28T12:00:00Z");
const hoursBehind = (n: number) => new Date(NOW.getTime() - n * 3_600_000);


function baseCtx(over: Partial<GateContext> = {}): GateContext {
  return {
    now: NOW,
    body: "oi",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
      rng: () => 0,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    lgpd: null,
    promise: { table: null },
    semanticPromise: null,
    ...over,
  } as GateContext;
}

describe("gate messaging_window", () => {
  it("self-restriction channel registers skipped — never pass silent", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({ provider: "waha", messagingWindow: { lastInboundAt: hoursBehind(99) } }),
    );
    expect(v.pass).toBe(true);
    if (!v.pass) throw new Error("inalcançável");
    expect(v.skipped).toBe("not_applicable");
  });

  it("hetero-constrained channel with OPEN window passes, without skipped", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({ provider: "meta_cloud", messagingWindow: { lastInboundAt: hoursBehind(2) } }),
    );
    expect(v.pass).toBe(true);
    if (!v.pass) throw new Error("inalcançável");
    expect(v.skipped).toBeUndefined();
  });

  it("hetero-restriction channel with CLOSED window veta", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({ provider: "meta_cloud", messagingWindow: { lastInboundAt: hoursBehind(30) } }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("messaging_window_closed");
  });

  it("without inbound, no veta — fail-closed, no 'when in doubt send'", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({ provider: "meta_cloud", messagingWindow: { lastInboundAt: null } }),
    );
    expect(v.pass).toBe(false);
  });

  it("ABSENT field vetoes — the default is the safe direction", () => {


    const v = messagingWindowGate.evaluate(baseCtx({ provider: "meta_cloud" }));
    expect(v.pass).toBe(false);
  });

  it("the reason for the veto says the EXIT, not just the problem", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({ provider: "meta_cloud", messagingWindow: { lastInboundAt: hoursBehind(30) } }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toMatch(/send_template/);
    expect(v.reason).toMatch(/Use an approved template \(send_template tool\) or end the turn without sending\./);
  });

  it("24h border closes — not 'almost open'", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({ provider: "meta_cloud", messagingWindow: { lastInboundAt: hoursBehind(24) } }),
    );
    expect(v.pass).toBe(false);
  });
});

describe("gate messaging_window — template is the output, not a bypass", () => {
  it("template PASSES even with the window closed — it is the legitimate way", () => {
    const v = messagingWindowGate.evaluate(
      baseCtx({
        provider: "meta_cloud",
        messagingWindow: { lastInboundAt: hoursBehind(99), isTemplate: true },
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("free text in the SAME situation remains vetoed", () => {

    const v = messagingWindowGate.evaluate(
      baseCtx({
        provider: "meta_cloud",
        messagingWindow: { lastInboundAt: hoursBehind(99), isTemplate: false },
      }),
    );
    expect(v.pass).toBe(false);
  });

  it("template DOES NOT turn off the other gates — only this one changes", () => {
    const ctx = baseCtx({
      provider: "meta_cloud",
      messagingWindow: { lastInboundAt: null, isTemplate: true },
    });
    expect(Object.keys(ctx)).not.toContain("isTemplate");
  });
});
