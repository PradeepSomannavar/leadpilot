/** COMANDOS DE CONTROLE ENVIADOS PELO CELULAR DO OPERADOR. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolverAgenteDaConversa, type CandidatoDeAgente } from "@/lib/ai/agents/agente-da-conversa";
import { logger } from "@/lib/logger";

export type ComandoDeCanal = "on" | "off";

/** Os dois literais aceitos, já normalizados. */
const LIGAR = "#on";
const DESLIGAR = "#off";

/**
 * Lê o comando de controle do corpo de uma mensagem. Devolve `"on"`, `"off"` ou
 * `null` quando o corpo não é um comando. Puro:
 */
export function lerComandoDeControle(body: string | null | undefined): ComandoDeCanal | null {
  if (typeof body !== "string") return null;
  const normalizado = body.trim().toLowerCase();
  if (normalizado === LIGAR) return "on";
  if (normalizado === DESLIGAR) return "off";
  return null;
}

/** O agente que atende ESTA conversa aceita comandos de celular (`#on`/`#off`)? */
export async function agenteAceitaComandoDeCelular(
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<boolean> {
  try {
    const { data: conversa, error: convErr } = await supabase
      .from("conversations")
      .select("channel_session_id, active_ai_agent_id")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (convErr) throw new Error(convErr.message);
    if (!conversa) return false;

    let versoesPublicadasNaSessao: string[] = [];
    if (conversa.channel_session_id) {
      const { data: versoes, error: versErr } = await supabase
        .from("ai_agent_versions")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("channel_session_id", conversa.channel_session_id)
        .eq("status", "published");
      if (versErr) throw new Error(versErr.message);
      versoesPublicadasNaSessao = (versoes ?? []).map((v) => v.id as string);
    }

    const { data: candidatos, error: agErr } = await supabase
      .from("ai_agents")
      .select("id, config, kind, is_active, paused_at, published_version_id, archived_at, priority, created_at")
      .eq("organization_id", organizationId)
      .is("archived_at", null);
    if (agErr) throw new Error(agErr.message);

    const { agente } = resolverAgenteDaConversa(
      (candidatos ?? []) as Array<CandidatoDeAgente & { config: unknown }>,
      {
        active_ai_agent_id: conversa.active_ai_agent_id as string | null,
        versoesPublicadasNaSessao,
      },
    );
    const cfg = (agente?.config ?? {}) as { aceita_comandos_celular?: unknown };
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
