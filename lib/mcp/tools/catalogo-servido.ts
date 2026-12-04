
import type { McpToolCatalogEntry } from "./catalogo";
import type { ToolBundle, ToolRisk } from "./pacotes";
import { IDS_DO_HARNESS, motivoDoHarness } from "./ferramentas-do-harness";


export interface HandlerDeclarado {
  name: string;
  description: string;
  category: string;
  requiresRole: string;
  requiresScope: string;
}


export interface CapacidadeServida {
  id: string;
  description: string;
  category: string;
  requires_role: string;
  requires_scope: string;
  rotulo: string;
  explicacao: string;
  o_que_toca: string;
  risco: ToolRisk;
  pacotes: ReadonlyArray<ToolBundle>;

  marcavel: boolean;

  motivo_nao_marcavel: string | null;
}

export function juntarCatalogoComHandlers(
  handlers: ReadonlyArray<HandlerDeclarado>,
  catalog: ReadonlyArray<McpToolCatalogEntry>,
): CapacidadeServida[] {
  const byName = new Map(catalog.map((entry) => [entry.name, entry]));

  return handlers.map((handler) => {
    const entry = byName.get(handler.name);
    if (!entry) {
      throw new Error(
        `mcp/tools: handler "${handler.name}" has no entry in lib/mcp/tools/catalogo/ — the screen would show the capability without a label or explanation`,
      );
    }
    return {
      id: handler.name,
      description: handler.description,
      category: handler.category,
      requires_role: handler.requiresRole,
      requires_scope: handler.requiresScope,
      rotulo: entry.rotulo,
      explicacao: entry.explicacao,
      o_que_toca: entry.oQueToca,
      risco: entry.risco,
      pacotes: entry.pacotes,
      marcavel: !IDS_DO_HARNESS.has(handler.name),
      motivo_nao_marcavel: motivoDoHarness(handler.name),
    };
  });
}
