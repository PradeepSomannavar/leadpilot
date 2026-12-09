
import { detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";
import { readJevConfig } from "@/lib/ai/decision/config";
import {
  notifyTeam,
  notifyByRule,
  wouldRunTurn,
  type RequestId,
  type ObservedRequests,
} from "@/lib/ai/decision/pedidos";
import { decideConversationEligibilityViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";
import { authorizationTtlMs } from "@/lib/ai/elegibilidade/gate";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { isLikelyOptOut, isOptOutRequest } from "@/lib/opt-out/deteccao";
import { aiDispatchModeSchema } from "@/lib/schemas/settings";
import type { createAdminClient } from "@/lib/supabase/admin";
import { loadCurrentConversation, extractCustomerRequests } from "@/workers/ai-sentiment-worker.pedidos";

type Admin = ReturnType<typeof createAdminClient>;

export interface SpokenRequest {
  organizationId: string;
  messageId: string;
  conversationId: string;

  transcricao: string;

  recebidaEm: string | null;
}


export function ruleMatchedTranscriptRequests(transcription: string): RequestId[] {
  const ids: RequestId[] = [];
  if (isOptOutRequest(transcription) || isLikelyOptOut(transcription)) ids.push("opt_out");
  if (detectHumanHandoffRequest(transcription)) ids.push("humano");
  return ids;
}


export async function evaluateSpokenRequests(admin: Admin, p: SpokenRequest): Promise<void> {
  try {
    const { data: conversation } = await admin
      .from("conversations")
      .select("id, channel_session_id, contact_id, is_group, active_ai_agent_id")
      .eq("id", p.conversationId)
      .eq("organization_id", p.organizationId)
      .maybeSingle();
    if (conversation === null) return;

    const { data: org } = await admin
      .from("organizations")
      .select("settings, locale")
      .eq("id", p.organizationId)
      .maybeSingle();
    const settings = (org as { settings?: unknown; locale?: string | null } | null)?.settings ?? null;
    const locale = (org as { locale?: string | null } | null)?.locale ?? null;



    const elegib = await decideConversationEligibilityViaSupabase(admin, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      agora: new Date(),
      ttlMs: authorizationTtlMs(process.env),
    });

    const row = conversation as {
      channel_session_id: string | null;
      contact_id: string | null;
      is_group: boolean | null;
      active_ai_agent_id: string | null;
    };

    const observados: ObservedRequests | null = await extractCustomerRequests(admin, {
      organizationId: p.organizationId,
      messageId: p.messageId,
      conversationId: p.conversationId,
      sessaoId: row.channel_session_id,
      contactId: row.contact_id,
      grupo: row.is_group === true,
      iaPodeResponder: elegib?.permite === true,
      atendimentoExterno: aiDispatchModeSchema.parse(
        (settings as { ai_dispatch_mode?: unknown } | null)?.ai_dispatch_mode,
      ) === "external",


      agentId: row.active_ai_agent_id,
      config: readJevConfig(settings),


      mensagem: p.transcricao,
      idioma: normalizeLanguage(locale),
    });
    if (observados === null) return;

    const readConversation = (): ReturnType<typeof loadCurrentConversation> =>
      loadCurrentConversation(admin, p.organizationId, p.conversationId, p.recebidaEm);



    if (wouldRunTurn(observados.entrada.turno)) {
      await notifyByRule(
        admin,
        {
          organizationId: p.organizationId,
          conversationId: p.conversationId,
          idioma: observados.entrada.idioma,
        },
        ruleMatchedTranscriptRequests(p.transcricao),
        readConversation,
      );
    }


    await notifyTeam(admin, observados, { chamouUmaPessoa: false }, readConversation);
  } catch (error) {


    logger.warn("[media-derive] os pedidos ditos no áudio não foram avaliados", {
      organization_id: p.organizationId,
      message_id: p.messageId,
      erro: error instanceof Error ? error.name : typeof error,
    });
  }
}
