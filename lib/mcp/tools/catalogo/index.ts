
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";
import { TOOLS_AGENDAMENTO } from "./agendamento";
import { TOOLS_ATENDIMENTO } from "./atendimento";
import { TOOLS_COMERCIO } from "./comercio";
import { TOOLS_DADOS_EXTERNOS } from "./dados-externos";
import { TOOLS_EVOLUCAO } from "./evolucao";
import { TOOLS_ESCALACAO } from "./escalacao";
import { TOOLS_FUNIL } from "./funil";
import { TOOLS_GOVERNANCA } from "./governanca";
import { TOOLS_HONORARIOS } from "./honorarios";
import { TOOLS_MARKETING } from "./marketing";
import { TOOLS_OPERACAO } from "./operacao";
import { TOOLS_RECEITAS_EXTERNAS } from "./receitas-externas";
import { TOOLS_RETENCAO } from "./retencao";
import type { McpToolCatalogEntry } from "./tipos";

export type { McpToolCatalogEntry } from "./tipos";
export { declararTools } from "./tipos";

export const TOOL_CATALOG: ReadonlyArray<McpToolCatalogEntry> = [
  ...TOOLS_AGENDAMENTO,
  ...TOOLS_ATENDIMENTO,
  ...TOOLS_ESCALACAO,
  ...TOOLS_FUNIL,
  ...TOOLS_GOVERNANCA,
  ...TOOLS_EVOLUCAO,
  ...TOOLS_COMERCIO,
  ...TOOLS_DADOS_EXTERNOS,
  ...TOOLS_RECEITAS_EXTERNAS,
  ...TOOLS_HONORARIOS,
  ...TOOLS_MARKETING,
  ...TOOLS_OPERACAO,
  ...TOOLS_RETENCAO,
];


if (process.env.NODE_ENV !== "production") {
  const seen = new Set<string>();
  for (const t of TOOL_CATALOG) {
    if (seen.has(t.name)) {
      throw new Error(
        `mcp/catalogo: tool "${t.name}" declared in more than one domain of lib/mcp/tools/catalogo/`,
      );
    }
    seen.add(t.name);
  }
}

export const VALID_TOOL_IDS: ReadonlyArray<string> = TOOL_CATALOG.map((t) => t.name);

export function catalogEntry(name: string): McpToolCatalogEntry | undefined {
  return TOOL_CATALOG.find((t) => t.name === name);
}


export function deModuloDesligado(name: string, enabled: readonly ModuloOpcional[]): boolean {
  const mod = catalogEntry(name)?.modulo;
  return mod !== undefined && !enabled.includes(mod);
}

/**
 * A capacidade e de algo que a ORGANIZACAO desligou? Entao, para ela, a
 * ferramenta nao existe. `ligadas` vem de `capacidadesDaOrganizacao()`.
 */
export function deCapacidadeDesligada(
  name: string,
  enabledLocal: readonly CapacidadeDaOrganizacao[],
): boolean {
  const capacity = catalogEntry(name)?.capacidade;
  return capacity !== undefined && !enabledLocal.includes(capacity);
}
