import type { SupabaseClient } from "@supabase/supabase-js";

import { enabledModules, type OptionalModule } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { isTelephonyInUse } from "@/lib/telephony/in-usage";

export const ORGANIZATION_CAPABILITIES = [
  "propostas",
  "telefonia",
  "cadencias",
  "apresentacao_do_catalogo",
  "capacidade_do_produto",
] as const;
export type OrganizationCapability = (typeof ORGANIZATION_CAPABILITIES)[number];


const MODULE_OF_CAPACITY: Record<OrganizationCapability, OptionalModule | null> = {
  propostas: "propostas",
  telefonia: null,
  cadencias: "cadencias",
  apresentacao_do_catalogo: null,
  capacidade_do_produto: null,
};

function object(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function enabledCapabilities(
  settings: unknown,
  modules: readonly OptionalModule[],
  telephonyAtUsageOfOrganization = false,
): OrganizationCapability[] {
  const ofCompany: OrganizationCapability[] = [];
  const proposals = object(object(settings)?.proposals);
  const moduleOfProposals = MODULE_OF_CAPACITY.propostas;
  if (proposals?.enabled === true && moduleOfProposals && modules.includes(moduleOfProposals)) {
    ofCompany.push("propostas");
  }

  if (telephonyAtUsageOfOrganization) ofCompany.push("telefonia");
  const cadences = object(object(settings)?.cadencias);
  const moduleOfCadences = MODULE_OF_CAPACITY.cadencias;
  if (cadences?.enabled === true && moduleOfCadences && modules.includes(moduleOfCadences)) {
    ofCompany.push("cadencias");
  }
  if (object(object(settings)?.catalogo)?.apresentacao === true) ofCompany.push("apresentacao_do_catalogo");
  if (object(object(settings)?.catalogo)?.capacidade === true) ofCompany.push("capacidade_do_produto");
  return ofCompany;
}

export async function organizationCapabilities(
  db: SupabaseClient,
  organizationId: string,
): Promise<OrganizationCapability[]> {
  try {
    const [{ data, error }, modules, telephony] = await Promise.all([
      db.from("organizations").select("settings").eq("id", organizationId).maybeSingle(),
      enabledModules(db),
      isTelephonyInUse(db, organizationId),
    ]);
    if (error) {
      logger.warn("capacidades da organização: leitura recusada — tratando todas como desligadas", {
        organization_id: organizationId,
        detalhe: (error as { message?: string }).message,
      });
      return [];
    }
    return enabledCapabilities((data as { settings?: unknown } | null)?.settings, modules, telephony);
  } catch (errorLocal) {
    logger.warn("capacidades da organização: leitura falhou — tratando todas como desligadas", {
      organization_id: organizationId,
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return [];
  }
}
