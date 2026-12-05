
import type { OptionalModule } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";

import type { McpToolCategory } from "../../types";
import type { ToolBundle, ToolRisk } from "../pacotes";

export interface McpToolCatalogEntry {

  name: string;

  category: McpToolCategory;



  rotulo: string;

  explicacao: string;

  oQueToca: string;
  risco: ToolRisk;

  pacotes: ReadonlyArray<ToolBundle>;
  /** Capacidade operada por PESSOA, nunca pelo agente. */
  apenasHumano?: boolean;

  modulo?: OptionalModule;
  /** Capacidade que a ORGANIZACAO liga para si (`lib/organizacao/capacidades.ts`). */
  capacidade?: CapacidadeDaOrganizacao;
}


export function declararTools(
  entries: ReadonlyArray<McpToolCatalogEntry>,
): ReadonlyArray<McpToolCatalogEntry> {
  return entries;
}
