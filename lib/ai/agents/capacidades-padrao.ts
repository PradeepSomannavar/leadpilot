
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { ligarPacote } from "@/lib/mcp/tools/selecao-por-pacote";


export const PACOTE_PADRAO_DO_ONBOARDING = "vender" as const;


export function catalogoComHandler() {
  const withHandler = new Set(allTools.map((t) => t.name));
  return TOOL_CATALOG.filter((c) => withHandler.has(c.name));
}

export function capacidadesPadraoDoOnboarding(): string[] {
  const catalog = catalogoComHandler();
  // `ligarPacote` já respeita as duas regras que importam: capacidade de risco
  // crítico nunca entra por pacote, e a ordem é a do catálogo (para o diff de …
  return ligarPacote([], catalog, PACOTE_PADRAO_DO_ONBOARDING);
}
