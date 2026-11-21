/** OS PEDIDOS DO CLIENTE DITOS EM ÁUDIO — a cola da transcrição (#2233). */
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
  /** A transcrição do áudio — o único texto que entra aqui, e que nunca sai em log. */
  transcricao: string;
  /** Quando a mensagem entrou (`messages.created_at`, como em `aConversaAgora`). */
  recebidaEm: string | null;
}

/** A regra de hoje sobre o TRANSCRITO, um pedido por vez. */
export function pedidosQueARegraViuNaTranscricao(transcricao: string): IdDoPedido[] {
  const ids: IdDoPedido[] = [];
  if (ehPedidoDeOptOut(transcricao) || ehOptOutProvavel(transcricao)) ids.push("opt_out");
  if (detectHumanHandoffRequest(transcricao)) ids.push("humano");
  return ids;
}

/** A cascata da onda 3 sobre a transcrição de um áudio do cliente. Nunca lança. */
export async function avaliarPedidosFalados(admin: Admin, p: PedidoFalado): Promise<void> {
  try {
    const { data: conversa } = await admin
      .from("conversations")
      .select("id, channel_session_id, contact_id, is_group, active_ai_agent_id")
      .eq("id", p.conversationId)
      .eq("organization_id", p.organizationId)
      .maybeSingle();
    if (conversa === null) return;

    const { data: org } = await admin
      .from("organizations")
      .select("settings, locale")
      .eq("id", p.organizationId)
      .maybeSingle();
    const settings = (org as { settings?: unknown; locale?: string | null } | null)?.settings ?? null;
    const locale = (org as { locale?: string | null } | null)?.locale ?? null;

    // Fail-closed como no worker de clima: sem saber se a IA pode responder
    // nesta conversa, não se pergunta nem se avisa.
    const elegib = await decidirElegibilidadeDaConversaViaSupabase(admin, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      agora: new Date(),
      ttlMs: ttlDaAutorizacaoMs(process.env),
    });

    const linha = conversa as {
      channel_session_id: string | null;
      contact_id: string | null;
      is_group: boolean | null;
      active_ai_agent_id: string | null;
    };

    const observados: PedidosObservados | null = await perguntarOsPedidosDoCliente(admin, {
      organizationId: p.organizationId,
      messageId: p.messageId,
      conversationId: p.conversationId,
      sessaoId: linha.channel_session_id,
      contactId: linha.contact_id,
      grupo: linha.is_group === true,
      iaPodeResponder: elegib?.permite === true,
      atendimentoExterno: aiDispatchModeSchema.parse(
        (settings as { ai_dispatch_mode?: unknown } | null)?.ai_dispatch_mode,
      ) === "external",
      // O agente ATIVO da conversa é quem paga a linha de custo em Uso de IA.
      // O worker de clima resolve o agente pela publicação da sessão;
      agentId: linha.active_ai_agent_id,
      config: lerConfigDoJev(settings),
      // É o TRANSCRITO que o Jev lê, e a regra de hoje roda sobre ele junto
      // (`regraDeHoje` acrescenta esta mensagem ao conjunto da rajada).
      mensagem: p.transcricao,
      idioma: normalizarIdioma(locale),
    });
    if (observados === null) return;

    const lerAConversa = (): ReturnType<typeof aConversaAgora> =>
      aConversaAgora(admin, p.organizationId, p.conversationId, p.recebidaEm);

    // O MESMO portão para as duas camadas: onde o turno não rodaria, nem a
    // regra avisa nem o Jev é perguntado.
    if (turnoRodaria(observados.entrada.turno)) {
      await avisarPelaRegra(
        admin,
        {
          organizationId: p.organizationId,
          conversationId: p.conversationId,
          idioma: observados.entrada.idioma,
        },
        pedidosQueARegraViuNaTranscricao(p.transcricao),
        lerAConversa,
      );
    }
    // O clima desta mensagem não correu (o corpo do áudio chega vazio na
    // `message.received`): ninguém chamou uma pessoa pelo caminho dele.
    await avisarAEquipe(admin, observados, { chamouUmaPessoa: false }, lerAConversa);
  } catch (erro) {
    // Sem a transcrição no log: nome do erro basta para saber onde olhar, e o
    // áudio já está gravado como texto — é o que a derivação existia para isso.
    logger.warn("[media-derive] os pedidos ditos no áudio não foram avaliados", {
      organization_id: p.organizationId,
      message_id: p.messageId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
  }
}
