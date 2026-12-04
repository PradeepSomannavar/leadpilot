import { describe, expect, it } from "vitest";

import { explainSendResult } from "@/lib/channels/meta/send-template-outcome";
import type { SendTemplateResult } from "@/lib/channels/meta/send-template";

const ALL: SendTemplateResult[] = [
  { sent: true, externalId: "wamid.X" },
  { sent: false, reason: "missing_values", missing: ["2", "3"] },
  { sent: false, reason: "stale" },
  { sent: false, reason: "missing" },
  { sent: false, reason: "not_approved" },
  { sent: false, reason: "api_error", code: 132000, message: "params não batem" },
];

describe("explainSendResult — what the model reads", () => {
  it("success tells you to STOP talking, it doesn't just let you know that it worked", () => {


    const o = explainSendResult({ sent: true, externalId: "wamid.X" });
    expect(o.ok).toBe(true);
    expect(o.retriable).toBe(false);
    expect(o.message).toMatch(/Don't write anything else this turn:/i);
  });

  it("missing value is the ONLY case in which it is worth trying again", () => {


    for (const r of ALL) {
      const expected = !r.sent && r.reason === "missing_values";
      expect(explainSendResult(r).retriable, JSON.stringify(r)).toBe(expected);
    }
  });

  it("missing value NAME which ones — 'missing parameter' is not actionable", () => {
    const o = explainSendResult({ sent: false, reason: "missing_values", missing: ["2", "3"] });
    expect(o.message).toContain("2");
    expect(o.message).toContain("3");
  });

  it("every outcome tells the CONDUCT, not just the problem", () => {
    for (const r of ALL) {
      const { message } = explainSendResult(r);
      expect(message, JSON.stringify(r).trim()).not.toBe("");
    }
  });

  it("API error loads code and details — this is what the human reads in the log", () => {
    const o = explainSendResult({
      sent: false,
      reason: "api_error",
      code: 132000,
      message: "body: localizable_params (2) does not match (3)",
    });
    expect(o.message).toContain("132000");
    expect(o.message).toContain("localizable_params");
  });

  it("no message is generic — each outcome has its own", () => {
    const phrases = ALL.map((r) => explainSendResult(r).message);
    expect(new Set(phrases).size).toBe(ALL.length);
  });
});
