
import type { OptionalModule } from "@/lib/installation/modulos";
import type { OrganizationCapability } from "@/lib/organization/capacidades";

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
  /** Capacidade que a ORGANIZACAO liga para si (`lib/organization/capacidades.ts`). */
  capacidade?: OrganizationCapability;
}


export function declareTools(
  entries: ReadonlyArray<McpToolCatalogEntry>,
): ReadonlyArray<McpToolCatalogEntry> {
  return entries;
}
