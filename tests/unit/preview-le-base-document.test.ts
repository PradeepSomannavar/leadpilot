// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import type { ToolSet } from "ai";

import { applyPreviewPolicy, newPreviewResult, scenarioContext, type TurnPreview } from "@/lib/agent-engine/agent/preview";
import type { GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";

const ORG = "a4572000-0000-4000-8000-000000000001";
const CONTACT = "a4572000-0000-4000-8000-000000000002";

function gate(): GateContext {
  return { now: new Date("2026-11-13T15:00:00Z"), body: "", optedOut: false,
    provider: DEFAULT_CHANNEL_PROVIDER, messagingWindow: { lastInboundAt: new Date("2026-11-13T14:00:00Z") },
    pacing: { knobs: PACING_DEFAULTS, state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null }, crmDailyLimit: null },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] }, promise: { table: null },
    semanticPromise: null, disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null, casesEnabled: false, hasOpenCase: false, openedCaseThisTurn: false };
}

function preview(kind: TurnPreview["kind"]): TurnPreview {
  return { kind, organizationId: ORG, runId: CONTACT, agent: {}, context: scenarioContext([]),
    contactId: kind === "assisted" ? CONTACT : null, channelId: null, result: newPreviewResult() } as TurnPreview;
}

const OPTIONS = { toolCallId: "controle", messages: [], context: undefined };

describe("Test in direct_read mode", () => {
  it.each(["sandbox", "assisted"] as const)("%s: read_document performs the original reading", async (kind) => {
    const document = { ok: true, source_id: "doc-1", titulo: "Payment methods", texto: "Pix e cartão em até 3x." };
    const read = vi.fn(async (args: unknown) => document);
    const p = preview(kind);
    const tools = applyPreviewPolicy({ ler_documento: { execute: read } } as unknown as ToolSet, p, gate(), () => []);

    const out = await tools.ler_documento!.execute!({ source_id: "doc-1" }, OPTIONS);

    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]![0]).toEqual({ source_id: "doc-1" });
    expect(out).toEqual(document);
    expect(p.result.impediments).toEqual([]);
    expect(p.result.proposals).toEqual([]);
  });

  it("control: a piece of writing continues to become a proposal, without executing", async () => {
    const write = vi.fn(async () => ({ ok: true }));
    const p = preview("sandbox");
    const tools = applyPreviewPolicy({ save_lead_note: { execute: write } } as unknown as ToolSet, p, gate(), () => []);

    const out = await tools.save_lead_note!.execute!({ note: "x" }, OPTIONS);

    expect(write).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, status: "proposal_only" });
    expect(p.result.proposals).toEqual([{ tool: "save_lead_note", arguments: { note: "x" } }]);
  });
});
