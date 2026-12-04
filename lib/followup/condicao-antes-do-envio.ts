import type { FlowEdge, FlowNode } from "./graph-schema";
import { evaluateCondition, selectEdge, type LeadFacts } from "./node-handlers";




const MAX_UPLOAD = 8;


const FIELDS_REEVALUATED: ReadonlySet<string> = new Set(["lead_stage", "tag"]);

export interface CondicaoQueGoverna {
  condicao: Extract<FlowNode, { type: "condition" }>;

  esperado: boolean;
}


export function condicaoQueGoverna(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  idOfSend: string,
): CondicaoQueGoverna | null {
  let current = idOfSend;
  const visited = new Set<string>([current]);

  for (let step = 0; step < MAX_UPLOAD; step += 1) {
    const inputs = edges.filter((e) => e.target === current);


    if (inputs.length !== 1) return null;

    const input = inputs[0]!;
    const origin = nodes.find((n) => n.id === input.source);
    if (!origin || visited.has(origin.id)) return null;
    visited.add(origin.id);

    if (origin.type === "condition") {


      if (input.condition.type !== "cond_result") return null;
      if (origin.config.branching === "per_check") return null;

      if (origin.config.checks.some((c) => !FIELDS_REEVALUATED.has(c.field))) return null;
      return { condicao: origin, esperado: input.condition.value };
    }


    if (origin.type === "wait") {
      current = origin.id;
      continue;
    }



    return null;
  }
  return null;
}


export function desvioAntesDoEnvio(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  idOfSendLocal: string,
  lead: LeadFacts,
  instant: Date,
): { proximo: string; esperado: boolean; agora: boolean } | null {
  const governs = condicaoQueGoverna(nodes, edges, idOfSendLocal);
  if (!governs) return null;

  const now = evaluateCondition(governs.condicao.config, lead, instant);
  if (now === governs.esperado) return null;



  const output =
    selectEdge([...edges], governs.condicao.id, { type: "cond_result", value: now }) ??
    selectEdge([...edges], governs.condicao.id, { type: "always" });
  // Sem saída desenhada para o novo resultado, o envio NÃO sai: a condição
  // deixou de valer, e mandar a mensagem por falta de aresta seria decidir pelo …
  if (!output) return { proximo: governs.condicao.id, esperado: governs.esperado, agora: now };
  return { proximo: output.target, esperado: governs.esperado, agora: now };
}
