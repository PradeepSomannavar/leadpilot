/**
 * A junção entre o que o servidor SABE EXECUTAR (os handlers) e o que o humano
 * PRECISA LER para decidir (a camada de apresentação do catálogo).
 */
import type { McpToolCatalogEntry } from "./catalogo";
import type { ToolBundle, ToolRisk } from "./pacotes";
import { IDS_DO_HARNESS, motivoDoHarness } from "./ferramentas-do-harness";

/** Só o que a junção precisa de um handler — mantém a função testável sem zod. */
export interface HandlerDeclarado {
  name: string;
  description: string;
  category: string;
  requiresRole: string;
  requiresScope: string;
}

/** snake_case no wire, conforme a convenção da API (`CLAUDE.md`). */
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
  /**
   * `false` = a capacidade é do harness: a tela MOSTRA (o humano precisa saber
   * que aquilo existe e já acontece sozinho) e não deixa marcar.
   */
  marcavel: boolean;
  /** Por que não é marcável, em pt-BR para a tela. `null` quando é marcável. */
  motivo_nao_marcavel: string | null;
}

export function juntarCatalogoComHandlers(
  handlers: ReadonlyArray<HandlerDeclarado>,
  catalogo: ReadonlyArray<McpToolCatalogEntry>,
): CapacidadeServida[] {
  const porNome = new Map(catalogo.map((entrada) => [entrada.name, entrada]));

  return handlers.map((handler) => {
    const entrada = porNome.get(handler.name);
    if (!entrada) {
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
      rotulo: entrada.rotulo,
      explicacao: entrada.explicacao,
      o_que_toca: entrada.oQueToca,
      risco: entrada.risco,
      pacotes: entrada.pacotes,
      marcavel: !IDS_DO_HARNESS.has(handler.name),
      motivo_nao_marcavel: motivoDoHarness(handler.name),
    };
  });
}
