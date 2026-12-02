


export type ModoDeConhecimento = "busca" | "leitura_direta";


export const MODO_DE_CONHECIMENTO_PADRAO: ModoDeConhecimento = "busca";


export interface ContextoDeConhecimentoDoTurno {
  modo: ModoDeConhecimento;
  knowledgeSourceIds: readonly string[];
  activeKbVersionId: string | null;
}

export interface PlanoDeConhecimentoDoTurno {

  modo: ModoDeConhecimento;

  injetaIndice: boolean;

  montaLeitura: boolean;

  montaBusca: boolean;
}


export function lerModoDeConhecimento(config: unknown): ModoDeConhecimento {
  if (config === null || typeof config !== "object") return MODO_DE_CONHECIMENTO_PADRAO;
  const raw = (config as Record<string, unknown>).knowledge_mode;
  return raw === "leitura_direta" ? "leitura_direta" : MODO_DE_CONHECIMENTO_PADRAO;
}


export function modoEfetivoDeConhecimento(ctx: ContextoDeConhecimentoDoTurno): ModoDeConhecimento {
  if (ctx.modo !== "leitura_direta") return MODO_DE_CONHECIMENTO_PADRAO;
  return ctx.knowledgeSourceIds.length > 0 ? "leitura_direta" : MODO_DE_CONHECIMENTO_PADRAO;
}


export function planejarConhecimentoDoTurno(
  ctx: ContextoDeConhecimentoDoTurno,
): PlanoDeConhecimentoDoTurno {
  const mode = modoEfetivoDeConhecimento(ctx);
  const hasBase = ctx.knowledgeSourceIds.length > 0 || ctx.activeKbVersionId != null;
  if (!hasBase) {
    return { modo: mode, injetaIndice: false, montaLeitura: false, montaBusca: false };
  }
  if (mode === "leitura_direta") {
    return { modo: mode, injetaIndice: true, montaLeitura: true, montaBusca: false };
  }
  return { modo: mode, injetaIndice: false, montaLeitura: false, montaBusca: true };
}


export function aplicarGateDasFerramentasDeConhecimento(
  tools: object,
  ctx: ContextoDeConhecimentoDoTurno,
): void {
  const target = tools as Record<string, unknown>;
  const plan = planejarConhecimentoDoTurno(ctx);
  if (!plan.montaBusca) delete target.search_knowledge;
  if (!plan.montaLeitura) delete target.ler_documento;
}
