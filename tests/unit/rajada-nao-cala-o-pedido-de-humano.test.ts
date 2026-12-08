import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildOpeningMessage, unansweredInboundMessages } from "@/lib/agent-engine/agent/inbound-turn";
import { detectAmbiguousOptOut, detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const FIRST = "oi";
const SECOND = "quero falar com uma pessoa";


const context: LeadContext = {
  lead_id: "11111111-1111-4111-8111-111111111111",
  contact: { name: "Cristiano", phone: null, email: null, tags: [], is_blocked: false },
  conversation_id: "22222222-2222-4222-8222-222222222222",
  last_human_decision: null,
  messages: [
    { direction: "outbound", body: "Oi! Como posso ajudar?", sent_at: "2026-09-06T09:00:00-04:00" },
    { direction: "inbound", body: FIRST, sent_at: "2026-09-06T09:03:00-04:00" },
    { direction: "inbound", body: SECOND, sent_at: "2026-09-06T09:03:03-04:00" },
  ],
} as unknown as LeadContext;

describe("coalesced burst: turn responds to 1st and LISTEN to 2nd", () => {
  it("the current message block names the job message — the FIRST", () => {

    const opening = buildOpeningMessage(null, null, context, "sem notas", false, [], "", FIRST);

    expect(opening).toContain("## The customer's current message — priority source");
    expect(opening).toContain(JSON.stringify({ texto: FIRST }));


    expect(opening).not.toContain(JSON.stringify({ texto: SECOND }));
  });

  it("the human request from the 2nd message is heard — it's the line that the pin almost missed", () => {
    const pending = unansweredInboundMessages(context.messages);
    expect(pending).toEqual([FIRST, SECOND]);



    expect(detectHumanHandoffRequest(FIRST)).toBe(false);
    expect(pending.some((t) => detectHumanHandoffRequest(t))).toBe(true);
  });

  it("by MESSAGE, never amended: 'STOP' in the 2nd is still an isolated word", () => {
    const burst = [FIRST, "PARAR"];
    expect(detectAmbiguousOptOut(burst.join("\n"))).toBe(false);
    expect(burst.some((t) => detectAmbiguousOptOut(t))).toBe(true);
  });

  it("the cut is our last response — what has already been answered does not come back", () => {
    const alreadyAnswered: LeadContext["messages"] = [
      { direction: "inbound", body: "quero falar com um atendente", sent_at: "2026-09-05T10:00:00-04:00" },
      { direction: "outbound", body: "Claro, já chamo alguém.", sent_at: "2026-09-05T10:01:00-04:00" },
      { direction: "inbound", body: "obrigado", sent_at: "2026-09-06T09:03:00-04:00" },
    ] as unknown as LeadContext["messages"];


    expect(unansweredInboundMessages(alreadyAnswered)).toEqual(["obrigado"]);
  });

  it("concurrent record without body does not become pending message", () => {
    const withEmpty = [
      { direction: "outbound", body: "Hi!", sent_at: "2026-09-06T09:00:00-04:00" },
      { direction: "inbound", body: SECOND, sent_at: "2026-09-06T09:03:00-04:00" },
      { direction: "inbound", body: "   ", sent_at: "2026-09-06T09:03:02-04:00" },
    ] as unknown as LeadContext["messages"];
    expect(unansweredInboundMessages(withEmpty)).toEqual([SECOND]);
  });
});

const SOURCE = readFileSync(
  join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("wiring — the two questions read from different sources", () => {
  it("handoff, opt-out and urgency read pending inbounds, BY MESSAGE", () => {


    expect(SOURCE).toMatch(/const inboundsPendentes = unansweredInboundMessages\(/);
    expect(SOURCE).toMatch(/inboundsPendentes\.some\([\s\S]{0,200}?detectHumanHandoffRequest\(/);
    expect(SOURCE).toMatch(/inboundsPendentes\.some\(\(texto\) => detectAmbiguousOptOut\(texto\)\)/);
    expect(SOURCE).toMatch(/inboundsPendentes\.some\(\(texto\) => detectUrgencySignal\(texto\)\)/);

    expect(SOURCE).not.toMatch(/detectAmbiguousOptOut\(latestInboundSignal\(/);
  });

  it("the false-empty veto follows in the PINADA message — this is what the shift responds to", () => {
    const i = SOURCE.indexOf("send_message: tool({");
    const j = SOURCE.indexOf("update_lead_state: tool({", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    expect(SOURCE.slice(i, j)).toMatch(/claimsCurrentInboundIsEmpty\(body, mensagemDoJob\)/);
  });
});
