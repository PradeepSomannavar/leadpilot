import type { FlowEdge } from "./graph-schema";

/**
 * O par chave/rótulo de uma condição de aresta — o que o painel da aresta grava
 * e o que o fio mostra quando a origem não está no grafo.
 */
/** Stable key for a condition value — inverse of the `key` on the option it produced. */
export function conditionKey(condition: FlowEdge["condition"]): string {
  switch (condition.type) {
    case "always":
      return "always";
    case "class_match":
      return `class_match:${condition.value}`;
    case "cond_result":
      return `cond_result:${condition.value}`;
    case "branch":
      return `branch:${condition.branch_id}`;
  }
}

/** Human label for a condition value, used both by the options above and the edge's on-wire label. */
export function conditionLabel(condition: FlowEdge["condition"]): string {
  switch (condition.type) {
    case "always":
      return "Always";
    case "class_match":
      return condition.value === "no_reply" ? "No response" : condition.value;
    case "cond_result":
      return condition.value ? "Yes" : "No";
    case "branch":
      // Only the source node knows a branch's label. This file has no node in
      // scope, and nothing emits `branch` conditions until the builder switches …
      return condition.branch_id;
  }
}
