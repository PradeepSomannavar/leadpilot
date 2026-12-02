import { describe, expect, it } from "vitest";

import {
  isWindowOpen,
  windowRemainingMs,
  WINDOW_MS,
} from "@/lib/agent-engine/guardrails/messaging-window";

const T_0 = new Date("2026-07-28T12:00:00Z");
const h = (n: number) => new Date(T_0.getTime() + n * 3_600_000);

describe("24h window — derived from last_inbound_at, never saved", () => {
  it("open right after inbound", () => {
    expect(isWindowOpen(h(1), T_0)).toBe(true);
  });

  it("aberta em 23h59m59s", () => {
    expect(isWindowOpen(new Date(T_0.getTime() + WINDOW_MS - 1_000), T_0)).toBe(true);
  });

  it("CLOSED in exactly 24 hours — the border is exclusive", () => {
    expect(isWindowOpen(h(24), T_0)).toBe(false);
  });

  it("fechada em 25h", () => {
    expect(isWindowOpen(h(25), T_0)).toBe(false);
  });

  it("NO inbound none = CLOSED, not open", () => {
    expect(isWindowOpen(h(1), null)).toBe(false);
    expect(windowRemainingMs(h(1), null)).toBe(0);
  });

  it("inbound in the FUTURE does not extend the window beyond 24h", () => {


    expect(windowRemainingMs(T_0, h(5))).toBeLessThanOrEqual(WINDOW_MS);
  });

  it("remaining time is 0 when closed, never negative", () => {
    expect(windowRemainingMs(h(30), T_0)).toBe(0);
  });

  it("the remaining time shrinks as the window runs", () => {
    expect(windowRemainingMs(h(1), T_0)).toBe(WINDOW_MS - 3_600_000);
    expect(windowRemainingMs(h(23), T_0)).toBe(3_600_000);
  });

  it("open ⟺ remaining > 0 — the two functions cannot disagree", () => {


    for (const n of [0, 1, 12, 23.5, 24, 25, 100]) {
      expect(isWindowOpen(h(n), T_0)).toBe(windowRemainingMs(h(n), T_0) > 0);
    }
  });
});
