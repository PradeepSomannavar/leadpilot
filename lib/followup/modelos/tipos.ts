



import type { TriggerConfig } from "@/lib/followup/api-schemas";
import type { FlowGraph } from "@/lib/followup/graph-schema";


export const TEMPLATE_NICHES = ["clinica"] as const;
export type TemplateNiche = (typeof TEMPLATE_NICHES)[number];


export interface TemplateInput {

  stageId?: string;
}

export interface FollowupTemplate {

  id: string;
  nicho: TemplateNiche;

  nome: string;

  jornada: string;

  resumo: string;

  oQueDispara: string;

  pedeEtapa: boolean;
  handoffPolicy: "pause" | "cancel" | "allow";

  gatilho(input: TemplateInput): TriggerConfig;
  grafo: FlowGraph;
}


export function templateTouches(graph: FlowGraph): number {
  return graph.nodes.filter((n) => n.type === "action").length;
}


export function templateHorizonMs(graphLocal: FlowGraph): number {
  const outputs = new Map<string, string[]>();
  for (const e of graphLocal.edges) outputs.set(e.source, [...(outputs.get(e.source) ?? []), e.target]);
  const byId = new Map(graphLocal.nodes.map((n) => [n.id, n]));

  const memo = new Map<string, number>();
  const inProgress = new Set<string>();
  const path = (id: string): number => {
    const alreadySeen = memo.get(id);
    if (alreadySeen !== undefined) return alreadySeen;
    // Cinto de segurança: um ciclo faria esta recursão não terminar, e quem paga
    // seria a aba do navegador de quem só queria ver o catálogo.
    if (inProgress.has(id)) return 0;
    inProgress.add(id);
    const no = byId.get(id);
    const own =
      no?.type === "wait"
        ? no.config.mode === "fixed"
          ? no.config.duration_ms
          : no.config.max_ms
        : no?.type === "match_reply"
          ? no.config.grace_timeout_ms
          : no?.type === "ai_classify"
            ? no.config.grace_timeout_ms
            : 0;
    const after = (outputs.get(id) ?? []).reduce((largest, targetLocal) => Math.max(largest, path(targetLocal)), 0);
    const total = own + after;
    inProgress.delete(id);
    memo.set(id, total);
    return total;
  };

  const start = graphLocal.nodes.find((n) => n.type === "trigger");
  return start ? path(start.id) : 0;
}
