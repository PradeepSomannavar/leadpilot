/** As capacidades com que o primeiro agente da organização nasce. */
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { ligarPacote } from "@/lib/mcp/tools/selecao-por-pacote";

/** O pacote que o primeiro agente recebe ligado. */
export const PACOTE_PADRAO_DO_ONBOARDING = "vender" as const;

/**
 * O catálogo restrito ao que TEM handler. Uma entrada declarada sem
 * implementação viraria um id gravado em `tool_ids` que nunca monta ferramenta …
 */
export function catalogoComHandler() {
  const comHandler = new Set(allTools.map((t) => t.name));
  return TOOL_CATALOG.filter((c) => comHandler.has(c.name));
}

export function capacidadesPadraoDoOnboarding(): string[] {
  const catalogo = catalogoComHandler();
  // `ligarPacote` já respeita as duas regras que importam: capacidade de risco
  // crítico nunca entra por pacote, e a ordem é a do catálogo (para o diff de …
  return ligarPacote([], catalogo, PACOTE_PADRAO_DO_ONBOARDING);
}
