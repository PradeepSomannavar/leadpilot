import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import { tool } from "@/lib/agent-engine/edge/llm/run-model-call";
import {
  applyPreviewPolicy,
  newPreviewResult,
  scenarioContext,
  type TurnPreview,
} from "@/lib/agent-engine/agent/preview";
import { evaluateBeforeSend, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";


const NIGHT = new Date("2026-10-04T01:57:58Z");

const DAY = new Date("2026-10-04T15:00:00Z");

function context(now: Date, over: Partial<GateContext> = {}): GateContext {
  return {
    now,
    body: "",
    optedOut: false,
    provider: DEFAULT_CHANNEL_PROVIDER,

    messagingWindow: { lastInboundAt: now },
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: true, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    internalVocabularyEnforced: true,
    ...over,
  };
}

function preview(kind: TurnPreview["kind"]): TurnPreview {
  return {
    kind,
    organizationId: "org-do-teste",
    runId: "run-do-teste",
    contactId: kind === "assisted" ? "contato-real" : null,
    channelId: null,
    agent: {} as TurnPreview["agent"],
    context: scenarioContext([]),
    result: newPreviewResult(),
  };
}

const definition = (run: (args: unknown) => unknown) =>
  tool({
    inputSchema: z.object({ body: z.string().optional() }).passthrough(),
    execute: async (args) => run(args),
  });

async function call(
  tools: ReturnType<typeof applyPreviewPolicy>,
  name: string,
  args: unknown = {},
): Promise<unknown> {
  return tools[name]!.execute!(args, { toolCallId: "t", messages: [], context: undefined });
}

const ANSWER = "Que bom! Para eu te ajudar melhor: o chalé seria para lazer, moradia ou locação?";

describe("sandbox outside the submission window", () => {
  it("the PRODUCTION chain vetoes outside_window at night — the premise of the defect", () => {
    const r = evaluateBeforeSend({ ...context(NIGHT), body: ANSWER });
    expect(r.veto?.code).toBe("outside_window");
  });

  it("sandbox at night generates the candidate and warns about the embargo without blocking", async () => {
    const send = vi.fn();
    const p = preview("sandbox");
    const tools = applyPreviewPolicy(
      { send_message: definition(send) },
      p,
      context(NIGHT),
      () => [],
    );

    const returnValue = await call(tools, "send_message", { body: ANSWER });

    expect(send).not.toHaveBeenCalled();
    expect(p.result.candidates.map((c) => c.body)).toEqual([ANSWER]);
    expect(p.result.impediments).toEqual([]);
    expect(p.result.warnings.map((w) => w.code)).toEqual(["outside_window"]);

    const notice = p.result.warnings[0]!.message;
    expect(notice).toMatch(/In production this reply wouldn't go out now \(/);
    expect(notice).toMatch(/The test shows the reply anyway; no message was sent\./i);

    expect(returnValue).toMatchObject({ ok: true, status: "simulated" });

    const pacing = p.result.candidates[0]!.trace.find((t) => t.gate === "pacing");
    expect(pacing).toEqual({ gate: "pacing", verdict: "skipped", code: "sandbox_send_embargo" });
  });

  it("several candidates in the same shift do not repeat the warning", async () => {
    const p = preview("sandbox");
    const tools = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      p,
      context(NIGHT),
      () => [],
    );
    await call(tools, "send_message", { body: ANSWER });
    await call(tools, "send_message", { body: "E você já tem o terreno?" });
    expect(p.result.candidates).toHaveLength(2);
    expect(p.result.warnings).toHaveLength(1);
  });

  it("sandbox during the day does not receive any warning", async () => {
    const p = preview("sandbox");
    const tools = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      p,
      context(DAY),
      () => [],
    );
    await call(tools, "send_message", { body: ANSWER });
    expect(p.result.candidates).toHaveLength(1);
    expect(p.result.warnings).toEqual([]);
    const pacing = p.result.candidates[0]!.trace.find((t) => t.gate === "pacing");
    expect(pacing?.verdict).toBe("pass");
  });

  it("assisted DRAFT (real contact) remains vetoed by the window", async () => {
    const send = vi.fn();
    const p = preview("assisted");
    const tools = applyPreviewPolicy(
      { send_message: definition(send) },
      p,
      context(NIGHT),
      () => [],
    );

    const returnValue = await call(tools, "send_message", { body: ANSWER });

    expect(send).not.toHaveBeenCalled();
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments.map((i) => i.code)).toEqual(["outside_window"]);
    expect(p.result.warnings).toEqual([]);
    expect(returnValue).toMatchObject({ ok: false, error: { code: "outside_window" } });
  });

  it("opt-out continues to block the sandbox at night — the warning is not approval", async () => {
    const p = preview("sandbox");
    const tools = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      p,
      context(NIGHT, { optedOut: true }),
      () => [],
    );
    await call(tools, "send_message", { body: ANSWER });
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments.map((i) => i.code)).toEqual(["contato_bloqueado"]);
  });

  it("content gate continues to veto at night — and now it is being evaluated", async () => {
    const p = preview("sandbox");
    const tools = applyPreviewPolicy(
      { send_message: definition(vi.fn()) },
      p,
      context(NIGHT),
      () => [],
    );
    await call(tools, "send_message", {
      body: "Registrei aqui com update_lead_state e save_lead_note, pode deixar.",
    });
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments.map((i) => i.code)).toEqual(["internal_vocabulary_leak"]);
  });

  it("handoff and writing to CRM follow PROPOSAL at night — no executor runs", async () => {
    const handoff = vi.fn(),
      stage = vi.fn(),
      send = vi.fn();
    const p = preview("sandbox");
    const tools = applyPreviewPolicy(
      {
        request_human_handoff: definition(handoff),
        update_lead_state: definition(stage),
        send_message: definition(send),
      },
      p,
      context(NIGHT),
      () => [],
    );
    const r1 = await call(tools, "request_human_handoff", { reason: "pediu humano" });
    const r2 = await call(tools, "update_lead_state", { stage: "contacted" });
    await call(tools, "send_message", { body: ANSWER });

    expect(handoff).not.toHaveBeenCalled();
    expect(stage).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(r1).toMatchObject({ ok: true, status: "proposal_only" });
    expect(r2).toMatchObject({ ok: true, status: "proposal_only" });
    expect(p.result.proposals.map((x) => x.tool)).toEqual([
      "request_human_handoff",
      "update_lead_state",
    ]);
    expect(p.result.restrictions).toContain("preview_no_client_effects");
  });
});
