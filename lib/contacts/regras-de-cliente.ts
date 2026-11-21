/** AS REGRAS QUE DECIDEM "É CLIENTE?" — lidas do banco de UMA vez (#3644). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { regrasDeCliente, type RegrasDeCliente } from "@/lib/schemas/settings";

/** O estado de uma organização que nunca configurou nada — e o de toda falha. */
export const REGRAS_DE_CLIENTE_PADRAO: RegrasDeCliente = {
  pelaAgenda: false,
  pelaVenda: false,
  posVendaDias: 0,
};

export async function lerRegrasDeCliente(
  db: SupabaseClient,
  organizationId: string,
): Promise<RegrasDeCliente> {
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
    return REGRAS_DE_CLIENTE_PADRAO;
  }
  if (!data) return REGRAS_DE_CLIENTE_PADRAO;
  return regrasDeCliente((data as { settings?: unknown }).settings);
}
