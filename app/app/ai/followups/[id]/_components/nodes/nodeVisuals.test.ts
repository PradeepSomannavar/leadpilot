import { describe, expect, it } from "vitest";

import { validateFlowForPublish } from "@/lib/followup/validate-publish";
import { RESERVED_BRANCH_IDS, type FlowGraph } from "@/lib/followup/graph-schema";

import { describeNodeConfig, NODE_VISUAL_LIST, NODE_VISUALS, defaultActionConfig } from "./nodeVisuals";

/** In Portuguese, the dictionary returns the key itself — the provider's `t` uses the key's language. */
const pt = (text: string) => text;

describe("describeNodeConfig — end node", () => {
  it.each([
    ["converted", "Converted"],
    ["exhausted", "Exhausted"],
    ["custom", "Custom"],
  ] as const)("outcome '%s' appears on the card as '%s'", (outcome, expected) => {
    expect(describeNodeConfig("end", { outcome }, pt)).toBe(expected);
  });
});

describe("NODE_VISUAL_LIST", () => {
  it("offers match_reply and repeat alongside the other nodes", () => {
    expect(NODE_VISUAL_LIST.map((v) => v.type)).toContain("match_reply");
    expect(NODE_VISUAL_LIST.map((v) => v.type)).toContain("repeat");
    expect(NODE_VISUAL_LIST.map((v) => v.type)).toContain("ai_classify");
  });
});

describe("describeNodeConfig — condition node", () => {
  const rules = [
    { id: "regra-1", field: "tag" as const, op: "contains" as const, value: "vip" },
    { id: "regra-2", field: "steps_taken" as const, op: "gte" as const, value: 3 },
  ];

  it("in combined mode, announces the combinator, which is what decides", () => {
    expect(describeNodeConfig("condition", { combinator: "and", checks: rules }, pt)).toBe("2 conditions · AND");
    expect(describeNodeConfig("condition", { combinator: "or", checks: rules }, pt)).toBe("2 conditions · OR");
  });

  it("in one-output-per-rule mode, announces NO combinator at all", () => {
    const text = describeNodeConfig("condition", {
      combinator: "and",
      branching: "per_check",
      checks: rules,
    }, pt);
    expect(text).toBe("2 rules · one output per rule");
    expect(text).not.toMatch(/\bE\b|\bOU\b/);
  });

  it("a single rule does not become '1 regras' — the plural belongs to the reader, not the code", () => {
    expect(describeNodeConfig("condition", { combinator: "and", checks: [rules[0]!] }, pt)).toBe("1 condition · AND");
    expect(
      describeNodeConfig("condition", { combinator: "and", branching: "per_check", checks: [rules[0]!] }, pt),
    ).toBe("1 rule · one output per rule");
  });
});

describe("no card speaks the database's language", () => {
  const JARGAO = /\b(grace|timeout|class_match|no_reply|branch|steps_taken|lead_stage|per_check)\b/i;

  it.each(NODE_VISUAL_LIST.map((v) => [v.type, v] as const))("the '%s' card", (_type, visual) => {
    for (const idioma of [pt]) {
      const text = describeNodeConfig(visual.type, visual.defaultConfig(), idioma);
      expect(text, `subtítulo de ${visual.type}: ${text}`).not.toMatch(JARGAO);
      expect(text.trim()).not.toBe("");
    }
  });

  it("the wait time uses the same shape as the wait card: '15 min'", () => {
    expect(
      describeNodeConfig("ai_classify", { classes: ["a", "b"], grace_timeout_ms: 900_000, target: "last_reply" }, pt),
    ).toBe("2 classes · wait 15 min");
    expect(
      describeNodeConfig("ai_classify", { classes: ["a"], grace_timeout_ms: 900_000, target: "last_reply" }, pt),
    ).toBe("1 class · wait 15 min");
    expect(describeNodeConfig("wait", { mode: "fixed", duration_ms: 600_000 }, pt)).toBe("10 min");
  });

});

describe("the classification node starts out speaking Portuguese", () => {

  it("no default name collides with a reserved branch from the contract", () => {
    const { classes } = NODE_VISUALS.ai_classify.defaultConfig() as { classes: string[] };
    for (const className of classes) expect(RESERVED_BRANCH_IDS as readonly string[]).not.toContain(className);
  });
});

describe("the condition node does not start out deciding on its own", () => {
  it("the default rule is left to be filled in, and publish does not let it through", () => {
    // It used to be `passos ≥ 0`: true for every lead, and looked like a complete rule on the card.
    const config = NODE_VISUALS.condition.defaultConfig();
    const graph: FlowGraph = {
      nodes: [
        { id: "t1", type: "trigger", label: "t1", position: { x: 0, y: 0 }, config: {} },
        { id: "c1", type: "condition", label: "c1", position: { x: 0, y: 0 }, config } as FlowGraph["nodes"][number],
        { id: "fim", type: "end", label: "fim", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e1", source: "t1", target: "c1", priority: 0, condition: { type: "always" } },
        { id: "e2", source: "c1", target: "fim", priority: 0, condition: { type: "cond_result", value: true } },
        { id: "e3", source: "c1", target: "fim", priority: 0, condition: { type: "cond_result", value: false } },
      ],
    };
    const r = validateFlowForPublish(graph);
    expect(r.ok ? [] : r.errors.map((e) => e.code)).toEqual(["empty_check_value"]);
  });
});

describe("configPadraoDaAcao", () => {
  it("the return trigger starts as fixed text; the others, as an AI message", () => {
    expect(defaultActionConfig("inbound_after_silence")).toEqual({
      mode: "text",
      body: "Set up this message.",
    });
    expect(defaultActionConfig()).toEqual({ mode: "ai_message", prompt_hint: "Set up this step." });
    expect(NODE_VISUALS.action.defaultConfig()).toEqual({
      mode: "ai_message",
      prompt_hint: "Set up this step.",
    });
  });
});

describe("follow-up palette (service flow, #1130)", () => {
  it("does not offer Question or Skill — the clock does not execute them", () => {
    const tipos = NODE_VISUAL_LIST.map((v) => v.type);
    expect(tipos).not.toContain("collect");
    expect(tipos).not.toContain("skill");
    expect(tipos).toContain("action");
  });
});
