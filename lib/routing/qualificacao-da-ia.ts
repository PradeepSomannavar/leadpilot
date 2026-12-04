import type { SupabaseClient } from "@supabase/supabase-js";

import { resolverAgenteDaConversa, type CandidatoDeAgente } from "@/lib/ai/agents/agente-da-conversa";
import { logger } from "@/lib/logger";

export interface FatosDaQualificacao {
  iaAtendeOCanal: boolean;
  passouParaHumano: boolean;
  agenteCalado: boolean;
  comHumano: boolean;
}

export function qualificacaoEmCurso(f: FatosDaQualificacao): boolean {
  if (!f.iaAtendeOCanal) return false;
  if (f.passouParaHumano) return false;
  if (f.agenteCalado) return false;
  if (f.comHumano) return false;
  return true;
}

export interface EsperaPelaIA {
  desde: string;
  avisada?: boolean;
}

export function lerEsperaPelaIA(metadata: Record<string, unknown> | null): EsperaPelaIA | null {
  const raw = metadata?.espera_pela_ia;
  if (!raw || typeof raw !== "object") return null;
  const { desde: since, avisada: notified } = raw as { desde?: unknown; avisada?: unknown };
  if (typeof since !== "string" || Number.isNaN(Date.parse(since))) return null;
  return { desde: since, avisada: notified === true };
}

export function prazoDaEspera(
  wait: EsperaPelaIA | null,
  now: Date,
  minutes: number,
): { desde: string; ate: string; vencida: boolean; avisada: boolean } {
  const sinceLocal = wait?.desde ?? now.toISOString();
  const until = new Date(Date.parse(sinceLocal) + minutes * 60_000);
  return {
    desde: sinceLocal,
    ate: until.toISOString(),
    vencida: now.getTime() >= until.getTime(),
    avisada: wait?.avisada === true,
  };
}

export function silenciadoAgora(untilLocal: string | null, nowLocal: Date): boolean {
  if (untilLocal === null) return false;
  const t = Date.parse(untilLocal);
  if (Number.isNaN(t)) return false;
  return t > nowLocal.getTime();
}

export interface ConversaParaQualificar {
  channel_session_id: string | null;
  active_ai_agent_id: string | null;
  bot_silenced_until: string | null;
  last_handoff_at: string | null;
  assigned_to_user_id: string | null;
}

export async function lerQualificacaoDaIA(
  supabase: Pick<SupabaseClient, "from">,
  organizationId: string,
  conversation: ConversaParaQualificar,
  nowLocal2: Date,
): Promise<boolean> {
  try {
    let versionsPublishedItemsInSession: string[] = [];
    if (conversation.channel_session_id) {
      const { data: versions, error: versionsErr } = await supabase
        .from("ai_agent_versions")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("channel_session_id", conversation.channel_session_id)
        .eq("status", "published");
      if (versionsErr) throw new Error(versionsErr.message);
      versionsPublishedItemsInSession = (versions ?? []).map((v) => v.id as string);
    }

    const { data: candidates, error: agentsErr } = await supabase
      .from("ai_agents")
      .select("id, kind, is_active, paused_at, published_version_id, archived_at, priority, created_at")
      .eq("organization_id", organizationId)
      .is("archived_at", null);
    if (agentsErr) throw new Error(agentsErr.message);

    const { agente: agent } = resolverAgenteDaConversa(
      (candidates ?? []) as CandidatoDeAgente[],
      {
        active_ai_agent_id: conversation.active_ai_agent_id,
        versoesPublicadasNaSessao: versionsPublishedItemsInSession,
      },
    );

    return qualificacaoEmCurso({
      iaAtendeOCanal: agent !== null,
      passouParaHumano: conversation.last_handoff_at !== null,
      agenteCalado: silenciadoAgora(conversation.bot_silenced_until, nowLocal2),
      comHumano: conversation.assigned_to_user_id !== null,
    });
  } catch (err) {
    logger.warn("[routing] não consegui ler o agente da conversa — distribuindo como antes", {
      organization_id: organizationId,
      channel_session_id: conversation.channel_session_id,
      error: err instanceof Error ? err.message.slice(0, 160) : String(err),
    });
    return false;
  }
}
