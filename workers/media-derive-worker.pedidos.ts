
import { detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";
import { lerConfigDoJev } from "@/lib/ai/decisao/config";
import {
  avisarAEquipe,
  avisarPelaRegra,
  turnoRodaria,
  type IdDoPedido,
  type PedidosObservados,
} from "@/lib/ai/decisao/pedidos";
import { decidirElegibilidadeDaConversaViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";
import { ttlDaAutorizacaoMs } from "@/lib/ai/elegibilidade/gate";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { ehOptOutProvavel, ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";
import { aiDispatchModeSchema } from "@/lib/schemas/settings";
import type { createAdminClient } from "@/lib/supabase/admin";
import { aConversaAgora, perguntarOsPedidosDoCliente } from "@/workers/ai-sentiment-worker.pedidos";

type Admin = ReturnType<typeof createAdminClient>;

export interface PedidoFalado {
  organizationId: string;
  messageId: string;
  conversationId: string;

  transcricao: string;

  recebidaEm: string | null;
}


export function pedidosQueARegraViuNaTranscricao(transcription: string): IdDoPedido[] {
  const ids: IdDoPedido[] = [];
  if (ehPedidoDeOptOut(transcription) || ehOptOutProvavel(transcription)) ids.push("opt_out");
  if (detectHumanHandoffRequest(transcription)) ids.push("humano");
  return ids;
}


export async function avaliarPedidosFalados(admin: Admin, p: PedidoFalado): Promise<void> {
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



    const elegib = await decidirElegibilidadeDaConversaViaSupabase(admin, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      agora: new Date(),
      ttlMs: ttlDaAutorizacaoMs(process.env),
    });

    const row = conversation as {
      channel_session_id: string | null;
      contact_id: string | null;
      is_group: boolean | null;
      active_ai_agent_id: string | null;
    };

    const observados: PedidosObservados | null = await perguntarOsPedidosDoCliente(admin, {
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
      config: lerConfigDoJev(settings),


      mensagem: p.transcricao,
      idioma: normalizarIdioma(locale),
    });
    if (observados === null) return;

    const readConversation = (): ReturnType<typeof aConversaAgora> =>
      aConversaAgora(admin, p.organizationId, p.conversationId, p.recebidaEm);



    if (turnoRodaria(observados.entrada.turno)) {
      await avisarPelaRegra(
        admin,
        {
          organizationId: p.organizationId,
          conversationId: p.conversationId,
          idioma: observados.entrada.idioma,
        },
        pedidosQueARegraViuNaTranscricao(p.transcricao),
        readConversation,
      );
    }


    await avisarAEquipe(admin, observados, { chamouUmaPessoa: false }, readConversation);
  } catch (error) {


    logger.warn("[media-derive] os pedidos ditos no áudio não foram avaliados", {
      organization_id: p.organizationId,
      message_id: p.messageId,
      erro: error instanceof Error ? error.name : typeof error,
    });
  }
}
