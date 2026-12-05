import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);
const WINDOW_DO_FAILSAFE = 2600;
const SOURCE_INGEST = fs.readFileSync(path.join(process.cwd(), "lib/waha/ingest.ts"), "utf8");

describe("wiring — casePromiseGate is named after the tenant manager", () => {
  it("send_message passes humanPromiseExtraTargets from agentConfig.handoffKeywords", () => {
    const i = SOURCE_INBOUND.indexOf("send_message: tool({");
    const j = SOURCE_INBOUND.indexOf("update_lead_state: tool({", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    const body = SOURCE_INBOUND.slice(i, j);
    expect(body).toMatch(/humanPromiseExtraTargets:\s*agentConfig\?\.handoffKeywords/);
  });
});

describe("wiring — open human case moves the lead to the handoff stage", () => {
  it("case_promise fail-safe (self-open-case) calls moveParaHandoffBestEffort", () => {
    const i = SOURCE_INBOUND.indexOf("chain.status === 'vetoed' && chain.code === 'case_promise_without_case'");
    expect(i).toBeGreaterThan(-1);
    const window = SOURCE_INBOUND.slice(i, i + WINDOW_DO_FAILSAFE);
    expect(window).toMatch(/openedCaseThisTurn = true;\s*\n\s*moverParaHandoffBestEffort\(/);
  });

  it("the open_human_case tool (model deliberate case) also calls moveToHandoffBestEffort", () => {
    const i = SOURCE_INBOUND.indexOf("rawTools.open_human_case = tool({");
    expect(i).toBeGreaterThan(-1);
    const window = SOURCE_INBOUND.slice(i, i + 1500);
    expect(window).toMatch(/openedCaseThisTurn = true;\s*\n\s*moverParaHandoffBestEffort\(/);
  });

  it("moveToHandoffBestEffort is best-effort — never overturns the turn (.catch, not throw)", () => {
    const i = SOURCE_INBOUND.indexOf("const moverParaHandoffBestEffort = ");
    expect(i).toBeGreaterThan(-1);
    const window = SOURCE_INBOUND.slice(i, i + 500);
    expect(window).toContain(".catch(");
  });
});

describe("wiring — urgent lead dammed by warm-up cap generates critical alert", () => {
  it("the rescheduling block by cap checks detectUrgencySignal and opens agent_inbox_items kind='handoff'", () => {
    const i = SOURCE_INBOUND.indexOf("pacingCapVeto !== null && outcomes.length === 0");
    expect(i).toBeGreaterThan(-1);
    const window = SOURCE_INBOUND.slice(i, i + 2000);
    expect(window).toContain("inboundsPendentes.some((texto) => detectUrgencySignal(texto))");
    expect(window).toMatch(/kind:\s*'handoff'/);
    expect(window).toMatch(/severity:\s*'critical'/);
  });
});

describe("wiring — manual response via WhatsApp temporarily silences the bot", () => {
  it("handleOutboundFromUserPhone calls pauseIaPorAtendimentoManual after recording the message", () => {
    const i = SOURCE_INGEST.indexOf("async function handleOutboundFromUserPhone(");
    expect(i).toBeGreaterThan(-1);
    const j = SOURCE_INGEST.indexOf("async function handleAck(", i);
    expect(j).toBeGreaterThan(i);
    const body = SOURCE_INGEST.slice(i, j);
    expect(body).toContain('sent_via: "external_device"');
    expect(body).toContain("pauseAiForManualCustomerService(admin, {");
    expect(body).toMatch(/pauseAiForManualCustomerService\(admin, \{[\s\S]{0,200}organizationId: session\.organization_id/);
  });

  it("the action on the automatic happens INSIDE the echo guard, never next to it", () => {
    const i = SOURCE_INGEST.indexOf("async function handleOutboundFromUserPhone(");
    const j = SOURCE_INGEST.indexOf("async function handleAck(", i);
    const body = SOURCE_INGEST.slice(i, j);
    expect(body).toMatch(
      /const ehEco = await ehEcoDeEnvioNosso\([^)]*\);[\s\S]{0,80}?if \(!ehEco\) \{/,
    );
    expect(body).toMatch(/if \(!ehEco\) \{[\s\S]{0,700}?pauseAiDurably\(/);
    expect(body).toMatch(/if \(!ehEco\) \{[\s\S]{0,900}?returnCustomerServiceToAgent\(/);


    expect(body).toMatch(/if \(!ehEco\) \{[\s\S]{0,2000}?pauseAiForManualCustomerService\(/);
    expect(body).toMatch(/if \(!ehEco\) \{[\s\S]{0,400}?agentAcceptsMobileCommand\(/);
  });
});
