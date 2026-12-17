


export type KnowledgeMode = "busca" | "leitura_direta";


export const DEFAULT_KNOWLEDGE_MODE: KnowledgeMode = "busca";


export interface TurnKnowledgeContext {
  modo: KnowledgeMode;
  knowledgeSourceIds: readonly string[];
  activeKbVersionId: string | null;
}

export interface TurnKnowledgePlan {

  modo: KnowledgeMode;

  injetaIndice: boolean;

  montaLeitura: boolean;

  montaBusca: boolean;
}


export function readKnowledgeMode(config: unknown): KnowledgeMode {
  if (config === null || typeof config !== "object") return DEFAULT_KNOWLEDGE_MODE;
  const raw = (config as Record<string, unknown>).knowledge_mode;
  return raw === "leitura_direta" ? "leitura_direta" : DEFAULT_KNOWLEDGE_MODE;
}


export function effectiveKnowledgeMode(ctx: TurnKnowledgeContext): KnowledgeMode {
  if (ctx.modo !== "leitura_direta") return DEFAULT_KNOWLEDGE_MODE;
  return ctx.knowledgeSourceIds.length > 0 ? "leitura_direta" : DEFAULT_KNOWLEDGE_MODE;
}


export function planTurnKnowledge(
  ctx: TurnKnowledgeContext,
): TurnKnowledgePlan {
  const mode = effectiveKnowledgeMode(ctx);
  const hasBase = ctx.knowledgeSourceIds.length > 0 || ctx.activeKbVersionId != null;
  if (!hasBase) {
    return { modo: mode, injetaIndice: false, montaLeitura: false, montaBusca: false };
  }
  if (mode === "leitura_direta") {
    return { modo: mode, injetaIndice: true, montaLeitura: true, montaBusca: false };
  }
  return { modo: mode, injetaIndice: false, montaLeitura: false, montaBusca: true };
}


export function applyKnowledgeToolsGate(
  tools: object,
  ctx: TurnKnowledgeContext,
): void {
  const target = tools as Record<string, unknown>;
  const plan = planTurnKnowledge(ctx);
  if (!plan.montaBusca) delete target.search_knowledge;
  if (!plan.montaLeitura) delete target.ler_documento;
}
