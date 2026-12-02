
import { describe, expect, it } from "vitest";

import { waitConfigSchema, type FlowNode } from "./graph-schema";
import { processNode } from "./node-handlers";
import { validateFlowForPublish } from "./validate-publish";

const NOW = new Date("2026-09-18T12:00:00.000Z");
const clock = () => NOW;
const TWENTY_EIGHT_DAYS = 28 * 24 * 60 * 60 * 1000;

function enrollment() {
  return {
    id: "enr-1",
    organization_id: "org-1",
    contact_id: "c-1",
    current_node_id: "w1",
    steps_taken: 1,
    status: "active" as const,
    timing_plan: null,
  };
}

function lead() {
  return { id: "c-1", stage_id: null, tags: [] as string[] };
}

function inWait(immune: boolean, duration = TWENTY_EIGHT_DAYS): FlowNode {
  return {
    id: "w1",
    type: "wait",
    label: "Follow-up",
    position: { x: 0, y: 0 },
    config: { mode: "fixed", duration_ms: duration, ...(immune ? { immune_to_reply: true } : {}) },
  } as FlowNode;
}

const edgeAlways = {
  id: "e1",
  source: "w1",
  target: "a1",
  condition: { type: "always" as const },
  priority: 0,
};

describe("waitConfigSchema — immune_to_reply", () => {
  it("fixed waits accept immunity", () => {
    const r = waitConfigSchema.safeParse({
      mode: "fixed",
      duration_ms: TWENTY_EIGHT_DAYS,
      immune_to_reply: true,
    });
    expect(r.success).toBe(true);
  });

  it("adaptive waits reject immunity", () => {
    const r = waitConfigSchema.safeParse({
      mode: "smart",
      min_ms: 300_000,
      max_ms: TWENTY_EIGHT_DAYS,
      immune_to_reply: true,
    });
    expect(r.success).toBe(false);
  });

  it("fixed waits still accept absent immunity fields", () => {
    const r = waitConfigSchema.safeParse({ mode: "fixed", duration_ms: 300_000 });
    expect(r.success).toBe(true);
  });
});

describe("processNode — immune waits project dormente", () => {
  it("immune waits sleep", () => {
    const r = processNode({
      node: inWait(true),
      edges: [edgeAlways],
      enrollment: enrollment(),
      lead: lead(),
      clock,
      waitElapsed: false,
    } as never);

    expect(r).toEqual({
      kind: "wait",
      next_eval_at: new Date(NOW.getTime() + TWENTY_EIGHT_DAYS),
      wake_status: "dormente",
    });
  });

  it("absent flag does NOT sleep; previous output remains byte-identical", () => {


    const r = processNode({
      node: inWait(false),
      edges: [edgeAlways],
      enrollment: enrollment(),
      lead: lead(),
      clock,
      waitElapsed: false,
    } as never);

    expect(r).toEqual({
      kind: "wait",
      next_eval_at: new Date(NOW.getTime() + TWENTY_EIGHT_DAYS),
    });
    expect("wake_status" in r).toBe(false);
  });

  it("expiry advances normally; clock wakes it", () => {
    const r = processNode({
      node: inWait(true),
      edges: [edgeAlways],
      enrollment: enrollment(),
      lead: lead(),
      clock,
      waitElapsed: true,
    } as never);

    expect(r).toEqual({ kind: "advance", next_node_id: "a1", next_eval_at: NOW });
  });
});

describe("validatePublish — immune_wait_too_short", () => {
  function graph(durationLocal: number, immune: boolean) {
    return {
      nodes: [
        { id: "t", type: "trigger", label: "t", position: { x: 0, y: 0 }, config: {} },
        {
          id: "w1",
          type: "wait",
          label: "espera",
          position: { x: 0, y: 0 },
          config: { mode: "fixed", duration_ms: durationLocal, ...(immune ? { immune_to_reply: true } : {}) },
        },
        {
          id: "a1",
          type: "action",
          label: "manda",
          position: { x: 0, y: 0 },
          config: { mode: "text", body: "oi" },
        },
        { id: "end", type: "end", label: "fim", position: { x: 0, y: 0 }, config: { outcome: "custom" } },
      ],
      edges: [
        { id: "e1", source: "t", target: "w1", condition: { type: "always" }, priority: 0 },
        { id: "e2", source: "w1", target: "a1", condition: { type: "always" }, priority: 0 },
        { id: "e3", source: "a1", target: "end", condition: { type: "always" }, priority: 0 },
      ],
    } as never;
  }

  function codes(r: ReturnType<typeof validateFlowForPublish>) {
    return r.ok ? [] : r.errors.map((e) => e.code);
  }

  it("rejects immunity for short waits", () => {
    const r = validateFlowForPublish(graph(600_000, true));
    expect(codes(r)).toContain("immune_wait_too_short");
  });

  it("accepts immunity from 24 hours", () => {
    const r = validateFlowForPublish(graph(86_400_000, true));
    expect(codes(r)).not.toContain("immune_wait_too_short");
  });

  it("nonimmune waits do not require minimum duration", () => {
    const r = validateFlowForPublish(graph(600_000, false));
    expect(codes(r)).not.toContain("immune_wait_too_short");
  });

  it("template rules still override immunity", () => {
    const g = graph(TWENTY_EIGHT_DAYS, true) as unknown as {
      nodes: Array<{ id: string; config: Record<string, unknown> }>;
    };
    const action = g.nodes.find((n) => n.id === "a1")!;
    action.config = { mode: "ai_message", prompt_hint: "retome o retorno de manutenção" };

    const r = validateFlowForPublish(g as never);
    expect(codes(r)).toContain("long_wait_needs_template");
  });
});
