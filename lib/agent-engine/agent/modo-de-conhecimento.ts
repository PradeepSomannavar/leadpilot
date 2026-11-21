/** MODO DE CONHECIMENTO DO AGENTE — `busca` (hoje) ou `leitura_direta` (#4133). */

/** Os modos aceitos pelo config do agente (o Zod valida na borda — ver guardrails-schema). */
export type ModoDeConhecimento = "busca" | "leitura_direta";

/** Default do produto: quem nunca escolheu continua no caminho de hoje. */
export const MODO_DE_CONHECIMENTO_PADRAO: ModoDeConhecimento = "busca";

/** O que o turno tem de conhecimento — vem do agente publicado. */
export interface ContextoDeConhecimentoDoTurno {
  modo: ModoDeConhecimento;
  knowledgeSourceIds: readonly string[];
  activeKbVersionId: string | null;
}

export interface PlanoDeConhecimentoDoTurno {
  /** O modo que o turno REALMENTE usa (já com o fallback do cabeçalho). */
  modo: ModoDeConhecimento;
  /** Injeta o índice de documentos no sufixo do prompt? */
  injetaIndice: boolean;
  /** Monta a ferramenta `ler_documento`? */
  montaLeitura: boolean;
  /** Monta a ferramenta `search_knowledge`? */
  montaBusca: boolean;
}

/**
 * Lê `ai_agents.config.knowledge_mode` com a direção segura: valor ausente ou
 * fora do vocabulário cai em `busca` (o comportamento de hoje), nunca no modo …
 */
export function lerModoDeConhecimento(config: unknown): ModoDeConhecimento {
  if (config === null || typeof config !== "object") return MODO_DE_CONHECIMENTO_PADRAO;
  const bruto = (config as Record<string, unknown>).knowledge_mode;
  return bruto === "leitura_direta" ? "leitura_direta" : MODO_DE_CONHECIMENTO_PADRAO;
}

/** Modo efetivo: `leitura_direta` exige lista de materiais para ter ids. */
export function modoEfetivoDeConhecimento(ctx: ContextoDeConhecimentoDoTurno): ModoDeConhecimento {
  if (ctx.modo !== "leitura_direta") return MODO_DE_CONHECIMENTO_PADRAO;
  return ctx.knowledgeSourceIds.length > 0 ? "leitura_direta" : MODO_DE_CONHECIMENTO_PADRAO;
}

/** O plano do turno — uma decisão, três consumidores (índice, montagem, gate). */
export function planejarConhecimentoDoTurno(
  ctx: ContextoDeConhecimentoDoTurno,
): PlanoDeConhecimentoDoTurno {
  const modo = modoEfetivoDeConhecimento(ctx);
  const temBase = ctx.knowledgeSourceIds.length > 0 || ctx.activeKbVersionId != null;
  if (!temBase) {
    return { modo, injetaIndice: false, montaLeitura: false, montaBusca: false };
  }
  if (modo === "leitura_direta") {
    return { modo, injetaIndice: true, montaLeitura: true, montaBusca: false };
  }
  return { modo, injetaIndice: false, montaLeitura: false, montaBusca: true };
}

/** Remove as ferramentas de conhecimento que ESTE turno não deve ter. */
export function aplicarGateDasFerramentasDeConhecimento(
  ferramentas: object,
  ctx: ContextoDeConhecimentoDoTurno,
): void {
  const alvo = ferramentas as Record<string, unknown>;
  const plano = planejarConhecimentoDoTurno(ctx);
  if (!plano.montaBusca) delete alvo.search_knowledge;
  if (!plano.montaLeitura) delete alvo.ler_documento;
}
