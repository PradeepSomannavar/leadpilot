import { describe, expect, it } from "vitest";

import type { FlowEdge, FlowGraph, FlowNode } from "./graph-schema";
import { validateFlowForPublish } from "./validate-publish";

const pos = { x: 0, y: 0 };

function trigger(id: string): FlowNode {
  return { id, type: "trigger", label: id, position: pos, config: {} };
}
function actionText(id: string): FlowNode {
  return { id, type: "action", label: `Enviar ${id}`, position: pos, config: { mode: "text", body: "oi" } };
}
function reminder(id: string): FlowNode {
  return {
    id,
    type: "internal_task",
    label: `Lembrete ${id}`,
    position: pos,
    config: {
      titulo: "Ligar para {{contact.name}}",
      vence_em_dias: 1,
      atribuir_a: "dono_do_lead",
      prioridade: "high",
    },
  };
}
function end(id: string): FlowNode {
  return { id, type: "end", label: id, position: pos, config: { outcome: "exhausted" } };
}

let seq = 0;
function edge(source: string, target: string): FlowEdge {
  seq += 1;
  return { id: `e${seq}`, source, target, priority: 0, condition: { type: "always" } };
}

function graph(nodes: FlowNode[], edges: FlowEdge[], onlyInternal = true): FlowGraph {
  return { nodes, edges, settings: { max_tentativas_pergunta: 3, somente_interno: onlyInternal } };
}

describe("internal-only flows", () => {
  it("positive control: internal reminders alone publish", () => {
    const g = graph(
      [trigger("t1"), reminder("n1"), end("e1")],
      [edge("t1", "n1"), edge("n1", "e1")],
    );
    expect(validateFlowForPublish(g)).toEqual({ ok: true });
  });

  it("⭐ sending nodes cause REJECTION", () => {
    const g = graph(
      [trigger("t1"), actionText("a1"), end("e1")],
      [edge("t1", "a1"), edge("a1", "e1")],
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toContain("interno_com_envio");
      expect(result.errors.find((e) => e.code === "interno_com_envio")?.node_id).toBe("a1");
    }
  });

  it("SAME sending node publishes without internal-only marker", () => {
    const g = graph(
      [trigger("t1"), actionText("a1"), end("e1")],
      [edge("t1", "a1"), edge("a1", "e1")],
      false,
    );
    expect(validateFlowForPublish(g)).toEqual({ ok: true });
  });

  it("internal_task belongs to follow-up surface", () => {
    const g = graph(
      [trigger("t1"), reminder("n1"), end("e1")],
      [edge("t1", "n1"), edge("n1", "e1")],
    );
    const result = validateFlowForPublish(g, { surface: "crm_automation" });
    expect(result).toEqual({ ok: true });
  });

  it("internal_task does NOT belong to service scripts", () => {
    const g = graph(
      [trigger("t1"), reminder("n1"), end("e1")],
      [edge("t1", "n1"), edge("n1", "e1")],
      false,
    );
    const result = validateFlowForPublish(g, { surface: "atendimento" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toContain("no_fora_da_superficie");
    }
  });
});
