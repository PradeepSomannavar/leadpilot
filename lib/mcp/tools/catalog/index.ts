
import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";
import { TOOLS_SCHEDULING } from "./appointment";
import { TOOLS_CUSTOMER_SERVICE } from "./customer-service";
import { TOOLS_COMMERCE } from "./comercio";
import { TOOLS_EXTERNAL_DATA } from "./external-data";
import { TOOLS_EVOLUTION } from "./evolution";
import { TOOLS_ESCALATION } from "./escalation";
import { TOOLS_PIPELINE } from "./pipeline";
import { TOOLS_GOVERNANCE } from "./governance";
import { TOOLS_PROFESSIONAL_FEES } from "./honorarios";
import { TOOLS_MARKETING } from "./marketing";
import { TOOLS_OPERATIONS } from "./operations";
import { TOOLS_EXTERNAL_REVENUE } from "./external-recipes";
import { TOOLS_RETENTION } from "./retention";
import type { McpToolCatalogEntry } from "./types";

export type { McpToolCatalogEntry } from "./types";
export { declareTools } from "./types";

export const TOOL_CATALOG: ReadonlyArray<McpToolCatalogEntry> = [
  ...TOOLS_SCHEDULING,
  ...TOOLS_CUSTOMER_SERVICE,
  ...TOOLS_ESCALATION,
  ...TOOLS_PIPELINE,
  ...TOOLS_GOVERNANCE,
  ...TOOLS_EVOLUTION,
  ...TOOLS_COMMERCE,
  ...TOOLS_EXTERNAL_DATA,
  ...TOOLS_EXTERNAL_REVENUE,
  ...TOOLS_PROFESSIONAL_FEES,
  ...TOOLS_MARKETING,
  ...TOOLS_OPERATIONS,
  ...TOOLS_RETENTION,
];


if (process.env.NODE_ENV !== "production") {
  const seen = new Set<string>();
  for (const t of TOOL_CATALOG) {
    if (seen.has(t.name)) {
      throw new Error(
        `mcp/catalogo: tool "${t.name}" declared in more than one domain of lib/mcp/tools/catalog/`,
      );
    }
    seen.add(t.name);
  }
}

export const VALID_TOOL_IDS: ReadonlyArray<string> = TOOL_CATALOG.map((t) => t.name);

export function catalogEntry(name: string): McpToolCatalogEntry | undefined {
  return TOOL_CATALOG.find((t) => t.name === name);
}


export function fromDisabledModule(name: string, enabled: readonly OptionalModule[]): boolean {
  const mod = catalogEntry(name)?.modulo;
  return mod !== undefined && !enabled.includes(mod);
}

/**
 * A capacidade e de algo que a ORGANIZACAO desligou? Entao, para ela, a
 * ferramenta nao existe. `ligadas` vem de `capacidadesDaOrganizacao()`.
 */
export function fromDisabledCapability(
  name: string,
  enabledLocal: readonly OrganizationCapability[],
): boolean {
  const capacity = catalogEntry(name)?.capacidade;
  return capacity !== undefined && !enabledLocal.includes(capacity);
}
