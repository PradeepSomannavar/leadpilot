
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolverAgenteDaConversa, type CandidatoDeAgente } from "@/lib/ai/agents/agente-da-conversa";
import { logger } from "@/lib/logger";

export type ComandoDeCanal = "on" | "off";


const ENABLE = "#on";
const DISABLE = "#off";


export function lerComandoDeControle(body: string | null | undefined): ComandoDeCanal | null {
  if (typeof body !== "string") return null;
  const normalized = body.trim().toLowerCase();
  if (normalized === ENABLE) return "on";
  if (normalized === DISABLE) return "off";
  return null;
}


export async function agenteAceitaComandoDeCelular(
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<boolean> {
  try {
    const { data: conversation, error: convErr } = await supabase
      .from("conversations")
      .select("channel_session_id, active_ai_agent_id")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (convErr) throw new Error(convErr.message);
    if (!conversation) return false;

    let versionsPublishedInSession: string[] = [];
    if (conversation.channel_session_id) {
      const { data: versions, error: versErr } = await supabase
        .from("ai_agent_versions")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("channel_session_id", conversation.channel_session_id)
        .eq("status", "published");
      if (versErr) throw new Error(versErr.message);
      versionsPublishedInSession = (versions ?? []).map((v) => v.id as string);
    }

    const { data: candidates, error: agErr } = await supabase
      .from("ai_agents")
      .select("id, config, kind, is_active, paused_at, published_version_id, archived_at, priority, created_at")
      .eq("organization_id", organizationId)
      .is("archived_at", null);
    if (agErr) throw new Error(agErr.message);

    const { agente: agent } = resolverAgenteDaConversa(
      (candidates ?? []) as Array<CandidatoDeAgente & { config: unknown }>,
      {
        active_ai_agent_id: conversation.active_ai_agent_id as string | null,
        versoesPublicadasNaSessao: versionsPublishedInSession,
      },
    );
    const cfg = (agent?.config ?? {}) as { aceita_comandos_celular?: unknown };
    return cfg.aceita_comandos_celular === true;
  } catch (err) {
    logger.warn("[comando-de-canal] configuração do agente ilegível — comando não aplicado", {
      organization_id: organizationId,
      conversation_id: conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
    });
    return false;
  }
}
