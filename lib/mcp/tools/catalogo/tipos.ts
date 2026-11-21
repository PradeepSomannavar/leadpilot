/** Shape de uma entrada do catalogo de tools. */
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";

import type { McpToolCategory } from "../../types";
import type { ToolBundle, ToolRisk } from "../pacotes";

export interface McpToolCatalogEntry {
  /** CONTRATO DE WIRE — imutavel depois de publicado. */
  name: string;
  /** Dirige requiresScope/requiresRole. Nao e rotulo de tela. */
  category: McpToolCategory;

  // ---- camada de apresentacao: o que o HUMANO le ----
  /** Verbo no infinitivo, pt-BR. Ex: "Mover oportunidade de etapa". */
  rotulo: string;
  /** O que acontece quando a IA usa isto, em portugues de gente (>= 40 chars). */
  explicacao: string;
  /** O recurso na linguagem do usuario. Ex: "Funil de vendas". */
  oQueToca: string;
  risco: ToolRisk;
  /** >= 1 pacote. Uma capacidade pode servir a mais de uma jornada. */
  pacotes: ReadonlyArray<ToolBundle>;
  /** Capacidade operada por PESSOA, nunca pelo agente. */
  apenasHumano?: boolean;
  /** Capacidade de um MODULO OPCIONAL da instalacao (`lib/instalacao/modulos.ts`). */
  modulo?: ModuloOpcional;
  /** Capacidade que a ORGANIZACAO liga para si (`lib/organizacao/capacidades.ts`). */
  capacidade?: CapacidadeDaOrganizacao;
}

/**
 * Helper de declaracao. Existe para dar erro de tipo no arquivo do dominio —
 * sem ele, o objeto so seria checado no agregador e a mensagem apontaria para …
 */
export function declararTools(
  entradas: ReadonlyArray<McpToolCatalogEntry>,
): ReadonlyArray<McpToolCatalogEntry> {
  return entradas;
}
