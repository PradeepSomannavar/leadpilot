
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


const FORMAT_OF_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export async function nomeDoAgenteDeIA(
  supabase: SupabaseClient,
  organizationId: string,
  agentId: string | null | undefined,
): Promise<string | null> {
  const id = agentId?.trim();
  if (!id || !FORMAT_OF_UUID.test(id)) return null;
  try {
    const { data, error } = await supabase
      .from("ai_agents")
      .select("name")
      .eq("organization_id", organizationId)
      .eq("id", id)
      .maybeSingle();
    if (error) {
      logger.warn("[assinatura] nome do agente não lido — assinatura cai no nome da IA", {
        organization_id: organizationId,
        // Só o código/erro do banco: nome de agente é da organização, mas o

        error: error.message.slice(0, 200),
      });
      return null;
    }
    const name = (data as { name?: string | null } | null)?.name?.trim();
    return name && name.length > 0 ? name : null;
  } catch (err) {
    logger.warn("[assinatura] leitura do nome do agente falhou — assinatura cai no nome da IA", {
      organization_id: organizationId,
      error: err instanceof Error ? err.name : "erro desconhecido",
    });
    return null;
  }
}
