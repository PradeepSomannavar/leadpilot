import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";


import {
  describeEvent,
  readableDuration,
  refDoNo,
  nodeSummary,
  edgeLabel,
  statusLabel,
  type DossierNode,
} from "./events-readable";
import type { FlowNode } from "./graph-schema";
import { ACTION_DEFERRED_EVENT, CLASSIFICATION_WAITING_EVENT, TURN_DISCARDED_EVENT } from "./node-handlers";

const wait: FlowNode = {
  id: "wait-1",
  type: "wait",
  label: "Let it cool",
  position: { x: 0, y: 0 },
  config: { mode: "fixed", duration_ms: 14_400_000 },
};

const nodes: Record<string, DossierNode> = {
  "wait-1": nodeSummary(wait),
  "action-1": nodeSummary({
    id: "action-1",
    type: "action",
    label: "First nudge",
    position: { x: 0, y: 0 },
    config: { mode: "ai_message", prompt_hint: "lembre do orçamento enviado" },
  }),
};

function event(over: Partial<Parameters<typeof describeEvent>[0]> = {}) {
  return {
    id: "e1",
    node_id: "wait-1",
    event_type: "wait_started",
    payload: {} as Record<string, unknown>,
    created_at: "2026-08-10T12:00:00.000Z",
    ...over,
  };
}

describe("duracaoLegivel", () => {
  it("describes minutes, hours and days using human units", () => {
    expect(readableDuration(1_800_000)).toBe("30 minutes");
    expect(readableDuration(3_600_000)).toBe("1 hour");
    expect(readableDuration(14_400_000)).toBe("4 hours");
    expect(readableDuration(172_800_000)).toBe("2 days");
  });

  it("impossible values never become strange UI numbers", () => {
    expect(readableDuration(Number.NaN)).toBe("undefined time");
    expect(readableDuration(-1)).toBe("undefined time");
  });
});

describe("resumoDoNo", () => {
  it("describes node behavior without exposing prompt instructions", () => {
    const r = nodeSummary({
      id: "a",
      type: "action",
      label: "Cutucada",
      position: { x: 0, y: 0 },
      config: { mode: "ai_message", prompt_hint: "SEGREDO DO PROMPT" },
    });
    expect(r.resumo).not.toContain("SEGREDO DO PROMPT");
    expect(r.resumo).toContain("the agent writes and sends the message");
  });

  it("fixed text never mentions the agent", () => {
    const r = nodeSummary({
      id: "a",
      type: "action",
      label: "Saudação",
      position: { x: 0, y: 0 },
      config: { mode: "text", body: "Hello, what is your name?" },
    });
    expect(r.resumo).toBe("sends a fixed text");
  });

  it("adaptive waits display owner-configured ranges", () => {
    const r = nodeSummary({
      id: "w",
      type: "wait",
      label: "Wait",
      position: { x: 0, y: 0 },
      config: { mode: "smart", min_ms: 3_600_000, max_ms: 86_400_000 },
    });
    expect(r.resumo).toBe("adaptive wait, between 1 hour and 1 day");
  });
});

describe("refDoNo — targets never disappear", () => {
  it("uses owner-provided step names", () => {
    expect(refDoNo("wait-1", nodes)).toBe("Let it cool");
  });

  it("steps outside pinned graphs explicitly display ids", () => {


    expect(refDoNo("wait-99", nodes)).toContain("wait-99");
    expect(refDoNo("wait-99", nodes)).toContain("step wait-99 (no longer exists in this flow)");
  });

  it("nodeless events invent no node", () => {
    expect(refDoNo(null, nodes)).toBe("no associated step");
  });
});

describe("descreveEvento", () => {
  it("translates engine steps and identifies location", () => {
    const r = describeEvent(
      event({ event_type: "node_advanced", payload: { next_node_id: "action-1" } }),
      nodes, "pt-BR",
    );
    expect(r.titulo).toBe("Moved forward");
    expect(r.detalhe).toBe("went to First nudge");
    expect(r.onde).toBe("Let it cool");
    expect(r.autor).toBe("motor");
  });

  it("failures include BOTH message and step", () => {
    const r = describeEvent(
      event({ event_type: "node_failed", payload: { error: "flow_version_not_found" } }),
      nodes, "pt-BR",
    );
    expect(r.detalhe).toBe("flow_version_not_found");
    expect(r.onde).toBe("Let it cool");
  });

  it("human intervention is explicitly human, distinct from automation", () => {
    expect(describeEvent(event({ event_type: "paused_manual" }), nodes, "pt-BR").autor).toBe("pessoa");
    expect(describeEvent(event({ event_type: "reactivity_replied" }), nodes, "pt-BR").autor).toBe("cliente");
  });

  it("closed-window deferrals display WAITING with date, not failure", () => {
    const r = describeEvent(
      event({
        node_id: "action-1",
        event_type: ACTION_DEFERRED_EVENT,
        payload: { until: "2026-08-11T12:00:00.000Z", reason: "outside_window" },
      }),
      nodes,
      "pt-BR",
    );
    expect(r.titulo).toBe("Held the sending until the allowed time");
    expect(r.detalhe).toContain("sends at");
    expect(r.autor).toBe("motor");
  });

  it("suspension-discarded turns explain reason and resumption (migration 0501)", () => {
    const r = describeEvent(
      event({ node_id: "action-1", event_type: TURN_DISCARDED_EVENT, payload: { motivo: "org_nao_operante" } }),
      nodes,
      "pt-BR",
    );
    expect(r.titulo).toBe("This step's send was discarded because the account was suspended");
    expect(r.detalhe).toBe("goes out in a new send when the account is reactivated");
  });

  it("PAUSE-discarded turns identify enrollment pause, not account (#2262)", () => {
    const r = describeEvent(
      event({ node_id: "action-1", event_type: TURN_DISCARDED_EVENT, payload: { motivo: "inscricao_pausada" } }),
      nodes,
      "pt-BR",
    );
    expect(r.titulo).toBe("This step's send was discarded because the enrollment is paused");
    expect(r.detalhe).toBe("goes out in a new send when the enrollment is resumed");
  });



  it("classifiers awaiting replies display waiting and deadline", () => {
    const r = describeEvent(
      event({ node_id: "action-1", event_type: CLASSIFICATION_WAITING_EVENT, payload: { until: "2026-08-11T12:00:00.000Z" } }),
      nodes,
      "pt-BR",
    );
    expect(r.titulo).toBe("Waiting for the client's reply");
    const deadline = new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date("2026-08-11T12:00:00.000Z"));
    expect(r.detalhe).toBe(
      `if they don't reply by ${deadline}, the flow continues without the reply`,
    );
    expect(r.autor).toBe("motor");
  });

  it("expired reply grace periods explain WHY advancement occurred", () => {
    const r = describeEvent(
      event({ event_type: "node_advanced", payload: { next_node_id: "action-1", class: "no_reply" } }),
      nodes,
      "pt-BR",
    );
    expect(r.titulo).toBe("The client didn't reply within the time limit");
    expect(r.detalhe).toBe("went to First nudge");
  });

  it("rejected moves state card did NOT move and explain why", () => {
    const r = describeEvent(
      event({
        node_id: "m1",
        event_type: "move_lead_failed",
        payload: { error: "Provide the reason for the loss.", codigo: "lost_reason_required" },
      }),
      nodes,
      "pt-BR",
    );
    expect(r.titulo).toBe("Couldn't move the card to the chosen stage");
    expect(r.detalhe).toBe("Provide the reason for the loss.");
    expect(r.autor).toBe("motor");
  });

  it("unknown event types remain visible without disguised jargon", () => {
    const r = describeEvent(event({ event_type: "passo_que_ainda_nao_existe" }), nodes, "pt-BR");
    expect(r.titulo).toBe("Step logged by the engine");

    expect(r.detalhe).toContain("passo_que_ainda_nao_existe");
  });
});

describe("rotuloDaAresta", () => {
  it("says when the path is followed", () => {
    expect(edgeLabel({ id: "e", source: "a", target: "b", priority: 0, condition: { type: "always" } })).toBe(
      "the normal path",
    );
    expect(
      edgeLabel({
        id: "e",
        source: "a",
        target: "b",
        priority: 0,
        condition: { type: "class_match", value: "no_reply" },
      }),
    ).toBe("when nobody replies");
    expect(
      edgeLabel({
        id: "e",
        source: "a",
        target: "b",
        priority: 0,
        condition: { type: "cond_result", value: false },
      }),
    ).toBe("when the condition is false");


    expect(
      edgeLabel({
        id: "e",
        source: "a",
        target: "b",
        priority: 0,
        condition: { type: "class_match", value: "warm" },
      }),
    ).toBe("when the AI classifies the reply as “warm”");
  });
});

describe("rotuloDoStatus", () => {
  it("distinct pauses have distinct names for distinct decisions", () => {
    expect(statusLabel("paused_manual")).toBe("Paused by a person");
    expect(statusLabel("paused_handoff")).toBe("Paused (human support)");
  });
});

describe("rotuloDaAresta — escape output depends on owning node", () => {
  const edge = { id: "e", source: "a", target: "b", priority: 0, condition: { type: "always" as const } };

  it("a single exit uses the normal path; a branched node uses the fallback", () => {
    expect(edgeLabel(edge, wait)).toBe("the normal path");
    const classify: FlowNode = {
      id: "ac1",
      type: "ai_classify",
      label: "Classify",
      position: { x: 0, y: 0 },
      config: { classes: ["Interessado"], grace_timeout_ms: 900_000, target: "last_reply" },
    };
    expect(edgeLabel(edge, classify)).toBe("in the other cases");
  });

  it("without the source node, keeps the normal path instead of inventing a branch", () => {
    expect(edgeLabel(edge)).toBe("the normal path");
  });
});

describe("rotuloDaAresta — named graph-v2 branches", () => {
  const classify: FlowNode = {
    id: "ac1",
    type: "ai_classify",
      label: "Classify",
    position: { x: 0, y: 0 },
    config: {
      classes: ["warm", "cold"],
      branches: [
        { id: "b-quente", label: "warm" },
        { id: "b-frio", label: "cold" },
      ],
      grace_timeout_ms: 900_000,
      target: "last_reply",
    },
  };
  const edgeLocal = (branchId: string) => ({
    id: "e",
    source: "ac1",
    target: "x",
    priority: 0,
    condition: { type: "branch" as const, branch_id: branchId },
  });

  it("uses the branch name from the node and identifies the AI as the decision-maker", () => {
    expect(edgeLabel(edgeLocal("b-quente"), classify)).toBe(
      "when the AI classifies the reply as “warm”",
    );
  });

  it("absent source nodes never echo internal branch_id", () => {


    expect(edgeLabel(edgeLocal("b-quente"))).toBe("through an unnamed path");
  });

  it("undeclared old branches never display raw ids", () => {
    expect(edgeLabel(edgeLocal("b-sumiu"), classify)).toBe("through an unnamed path");
  });

  it("deal rules are not described as people's replies", () => {
    const conditionLocal: FlowNode = {
      id: "c1",
      type: "condition",
      label: "Check the deal",
      position: { x: 0, y: 0 },
      config: {
        branching: "per_check",
        combinator: "and",
        checks: [
          { id: "r-quente", label: "Warm lead", field: "tag", op: "eq", value: "warm" },
          { id: "r-passos", field: "steps_taken", op: "gte", value: 3 },
        ],
      },
    };
    const forBranch = (id: string) => ({
      id: "e",
      source: "c1",
      target: "x",
      priority: 0,
      condition: { type: "branch" as const, branch_id: id },
    });

    expect(edgeLabel(forBranch("r-quente"), conditionLocal)).toBe("when the rule “Warm lead” holds");


    expect(edgeLabel(forBranch("r-passos"), conditionLocal)).not.toContain("r-passos");
    expect(edgeLabel(forBranch("r-passos"), conditionLocal)).toMatch(/^when/);
  });

  it("stage rules display stage NAMES, not engine comparison ids", () => {
    const ID_FROM_STAGE = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
    const conditionLocal2: FlowNode = {
      id: "c1",
      type: "condition",
      label: "Paid?",
      position: { x: 0, y: 0 },
      config: {
        branching: "per_check",
        combinator: "and",
        checks: [{ id: "regra-1", field: "lead_stage", op: "eq", value: ID_FROM_STAGE }],
      },
    };
    const forRule = { id: "e", source: "c1", target: "x", priority: 0, condition: { type: "branch" as const, branch_id: "regra-1" } };
    const names = { etapa: (id: string) => (id === ID_FROM_STAGE ? "Paid · Sales" : null) };

    expect(edgeLabel(forRule, conditionLocal2, names)).toBe("when the lead is in stage “Paid · Sales”");
  });

  it("reserved contract branches become phrases without node dependencies", () => {
    expect(edgeLabel(edgeLocal("no_reply"))).toBe("when nobody replies");
    expect(edgeLabel(edgeLocal("true"))).toBe("when the condition is true");
    expect(edgeLabel(edgeLocal("false"))).toBe("when the condition is false");
  });
});

describe("timing-plan events", () => {
  it("PLANNING requests are not disguised message requests", () => {


    const plan = describeEvent(
      event({ node_id: null, event_type: "turn_enqueued", payload: { purpose: "plan_timing" } }),
      nodes, "pt-BR",
    );
    expect(plan.titulo).toBe("Asked the agent to plan the wait times");

    const message = describeEvent(
      event({ event_type: "turn_enqueued", payload: { purpose: "send_message" } }),
      nodes, "pt-BR",
    );
    expect(message.titulo).toBe("Asked the agent to write the message");
  });

  it("decided plans become prose, not timing_plan_decidido codes", () => {
    const r = describeEvent(
      event({ event_type: "timing_plan_decidido", payload: { esperas: { "wait-1": {}, "wait-2": {} } } }),
      nodes, "pt-BR",
    );
    expect(r.titulo).toBe("The agent decided how long to wait at each step");
    expect(r.detalhe).toBe("2 planned waits");
  });

  it("abandoned plans appear as timeline FACTS, not silence", () => {
    const r = describeEvent(event({ event_type: "timing_plan_desistido" }), nodes, "pt-BR");
    expect(r.titulo).toBe("Continued without the timing plan");
    expect(r.detalhe).toContain("the agent didn't respond in time; each wait uses the configured maximum");
  });

  it("deal creation is provenance, not raw code", () => {
    const r = describeEvent(event({ event_type: "enrolled_by_lead_created" }), nodes, "pt-BR");
    expect(r.titulo).toBe("Started because the deal was created");
    expect(r.autor).toBe("motor");
  });

  it("customer return is provenance, not raw code", () => {
    const r = describeEvent(event({ event_type: "enrolled_by_inbound_after_silence" }), nodes, "pt-BR");
    expect(r.titulo).toBe("Started because the customer wrote again");
    expect(r.autor).toBe("motor");
  });
});
