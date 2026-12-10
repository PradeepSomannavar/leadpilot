import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { customerRules, type CustomerRules } from "@/lib/schemas/settings";

export const DEFAULT_CUSTOMER_RULES: CustomerRules = {
  pelaAgenda: false,
  pelaVenda: false,
  posVendaDias: 0,
};

export async function readCustomerRules(
  db: SupabaseClient,
  organizationId: string,
): Promise<CustomerRules> {
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();

  if (error) {
    logger.warn("[regras-de-cliente] leitura das regras falhou", {
      organization_id: organizationId,
      error: error.message,
    });
    return DEFAULT_CUSTOMER_RULES;
  }
  if (!data) return DEFAULT_CUSTOMER_RULES;
  return customerRules((data as { settings?: unknown }).settings);
}
