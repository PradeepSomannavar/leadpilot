import { describe, expect, it } from "vitest";

import { TRIGGER_EVENTS } from "@/lib/schemas/webhooks";
import { offeredTrigger } from "./labels";

describe("gatilhoOferecido", () => {
  it("without telephony, missed calls are absent", () => {
    expect(offeredTrigger("voice_call.missed", [])).toBe(false);
    expect(offeredTrigger("voice_call.missed", undefined)).toBe(false);
    expect(offeredTrigger("voice_call.missed", ["propostas"])).toBe(false);
  });

  it("with telephony, missed calls appear", () => {
    expect(offeredTrigger("voice_call.missed", ["telefonia"])).toBe(true);
  });

  it("a rule already saving the trigger still shows it", () => {
    expect(offeredTrigger("voice_call.missed", [], "voice_call.missed")).toBe(true);
  });

  it("triggers without a capability requirement appear for everyone", () => {
    const outros = TRIGGER_EVENTS.filter((ev) => ev !== "voice_call.missed");
    expect(outros.length).toBeGreaterThan(0);
    for (const ev of outros) expect(offeredTrigger(ev, [])).toBe(true);
  });
});
