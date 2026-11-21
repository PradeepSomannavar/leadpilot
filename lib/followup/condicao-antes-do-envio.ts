import type { FlowEdge, FlowNode } from "./graph-schema";
import { evaluateCondition, selectEdge, type LeadFacts } from "./node-handlers";

/** A CONDIÇÃO É REAVALIADA NO INSTANTE DO ENVIO, NÃO QUANDO O FLUXO PASSOU POR ELA. */

/** Quantos nós a travessia sobe antes de desistir — espera→espera em cadeia é raro e 8 é folga. */
const MAX_SUBIDA = 8;

/** Campos que nem o fluxo nem o relógio mudam entre a condição e o envio. */
const CAMPOS_REAVALIADOS: ReadonlySet<string> = new Set(["lead_stage", "tag"]);

export interface CondicaoQueGoverna {
  condicao: Extract<FlowNode, { type: "condition" }>;
  /** O que o caminho até o envio assumiu: veio pelo ramo do Sim (`true`) ou do Não. */
  esperado: boolean;
}

/**
 * A condição que governa este envio, ou `null` quando não há uma só e
 * inequívoca — e aí nada é reavaliado.
 */
export function condicaoQueGoverna(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  idDoEnvio: string,
): CondicaoQueGoverna | null {
  let atual = idDoEnvio;
  const visitados = new Set<string>([atual]);

  for (let passo = 0; passo < MAX_SUBIDA; passo += 1) {
    const entradas = edges.filter((e) => e.target === atual);
    // Zero = nó órfão. Mais de uma = o envio é alcançado por caminhos
    // diferentes, e não há UMA condição que o governe.
    if (entradas.length !== 1) return null;

    const entrada = entradas[0]!;
    const origem = nodes.find((n) => n.id === entrada.source);
    if (!origem || visitados.has(origem.id)) return null;
    visitados.add(origem.id);

    if (origem.type === "condition") {
      // Só o modo de duas saídas. `always` numa condição é a saída de escape, e
      // escape não é promessa de nada — reavaliar seria inventar intenção.
      if (entrada.condition.type !== "cond_result") return null;
      if (origem.config.branching === "per_check") return null;
      // Só reavalia o que muda FORA do fluxo e que o relógio não mexe.
      if (origem.config.checks.some((c) => !CAMPOS_REAVALIADOS.has(c.field))) return null;
      return { condicao: origem, esperado: entrada.condition.value };
    }

    // Atravessa espera: é o nó que cria a defasagem que isto conserta.
    if (origem.type === "wait") {
      atual = origem.id;
      continue;
    }

    // Qualquer outro nó no caminho (classificação, menu, outra ação) é decisão
    // própria e mais recente que a condição — parar aqui é o conservador.
    return null;
  }
  return null;
}

/**
 * `null` = pode enviar (nada a reavaliar, ou a condição diz o mesmo).
 * Caso contrário, o nó para onde o fluxo deve seguir em vez de enviar.
 */
export function desvioAntesDoEnvio(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  idDoEnvio: string,
  lead: LeadFacts,
  instante: Date,
): { proximo: string; esperado: boolean; agora: boolean } | null {
  const governa = condicaoQueGoverna(nodes, edges, idDoEnvio);
  if (!governa) return null;

  const agora = evaluateCondition(governa.condicao.config, lead, instante);
  if (agora === governa.esperado) return null;

  // Para onde a condição aponta AGORA. `selectEdge` é o MESMO seletor que o
  // motor usa no nó de condição — o desvio não pode escolher aresta por outra …
  const saida =
    selectEdge([...edges], governa.condicao.id, { type: "cond_result", value: agora }) ??
    selectEdge([...edges], governa.condicao.id, { type: "always" });
  // Sem saída desenhada para o novo resultado, o envio NÃO sai: a condição
  // deixou de valer, e mandar a mensagem por falta de aresta seria decidir pelo …
  if (!saida) return { proximo: governa.condicao.id, esperado: governa.esperado, agora };
  return { proximo: saida.target, esperado: governa.esperado, agora };
}
