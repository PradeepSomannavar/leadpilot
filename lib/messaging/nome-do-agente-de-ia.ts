/** O NOME DE QUEM FALOU, quando quem falou é uma IA (#3310). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** `ai_agents.id` é uuid: id em outro formato nem chega ao banco (aviso do sistema). */
const FORMATO_DE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O `ai_agents.name` do agente que enviou, ou `null` quando não há o que
 * resolver (mensagem sem agente, id fora do formato, agente de outra …
 */
export async function nomeDoAgenteDeIA(
  supabase: SupabaseClient,
  organizationId: string,
  agentId: string | null | undefined,
): Promise<string | null> {
  const id = agentId?.trim();
  if (!id || !FORMATO_DE_UUID.test(id)) return null;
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
        // motivo da falha é o que interessa aqui.
        error: error.message.slice(0, 200),
      });
      return null;
    }
    const nome = (data as { name?: string | null } | null)?.name?.trim();
    return nome && nome.length > 0 ? nome : null;
  } catch (err) {
    logger.warn("[assinatura] leitura do nome do agente falhou — assinatura cai no nome da IA", {
      organization_id: organizationId,
      error: err instanceof Error ? err.name : "erro desconhecido",
    });
    return null;
  }
}
