import { audit } from "@/lib/audit";
import { idsDosCanaisDesativados } from "@/lib/channels/desativado";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";
import type { AtribuicaoDeAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import type { CanonicalLostReason } from "@/lib/schemas/leads";
import {
  ehAPrimeiraMensagemDoContato,
  estamparOrigemDaPagina,
  extrairOrigemDaPagina,
} from "@/lib/leads/origem-do-site";
import { logger } from "@/lib/logger";
import { PADRAO_DO_REF } from "@/lib/plataformas-de-anuncio/captura-de-clique";
import { extrairEEstamparAtribuicaoGoogle } from "@/lib/plataformas-de-anuncio/google/atribuicao";
import { casarClickRef } from "@/lib/plataformas-de-anuncio/meta/captura-de-clique";
import { casarOrigemPorHorario } from "@/lib/leads/origem-por-horario";
import type { createAdminClient } from "@/lib/supabase/admin";
import { ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";
import { classificarSemInteresse } from "@/lib/opt-out/sem-interesse";
import { registrarSemInteresse } from "@/lib/lgpd/registrar-sem-interesse";
import { campanhaDeProspeccaoDaConversa } from "@/lib/lgpd/sem-interesse";
import {
  criarTarefaDeRetomada,
  dentroDaJanelaDaProspeccao,
  lerJanelaDaProspeccao,
} from "@/lib/prospecting/resposta-da-prospeccao";
import { portaDaAplicacao } from "@/lib/db";
import { encerrarFollowupsDaProspeccao } from "@/lib/followup/encerrar-pela-recusa";
import { ehContatoDoNumeroInterno } from "@/lib/escalacao/numero-interno-de-aviso";
import { acelerarFollowupDoInbound, drenarEventosDoInbound } from "@/lib/dev/kick-local-pipeline";
import { origemDoNegocioPeloCanal } from "@/lib/channels/origem-do-negocio";
import { autorizarContatoParaIA } from "@/lib/ai/elegibilidade/autorizacao";
import { casarCampanha, lerCampanhas } from "@/lib/ai/elegibilidade/campanha";
import { lerPessoalDoContato } from "@/lib/contacts/contato-pessoal";
import { moduloQueAssumeAEntrada } from "@/lib/modulos/desvios-da-entrada";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { applyReactivityEvent, createSupabaseReactivityClient } from "@/lib/followup/reactivity";
import { aplicarRespostaNaCampanha } from "@/lib/campanhas/resposta";
import { marcarConversaComMensagem } from "@/lib/channels/marcar-conversa";
import { capturarRespostaDeSatisfacao } from "@/lib/atendimento/satisfacao";

type Admin = ReturnType<typeof createAdminClient>;


export interface EntradaDeMensagem {
  organizationId: string;
  contactId: string;
  conversationId: string;
  messageId: string | null;
  channelSessionId: string;
  texto: string | null;
  nomeDoContato: string | null;
  requestId?: string;
  origem: string;
  canal?: string;
}

export async function aplicarEfeitosPosEntrada(
  admin: Admin,
  entry: EntradaDeMensagem,
): Promise<void> {
  if (await ehContatoDoNumeroInterno(admin, entry.organizationId, entry.contactId)) {
    logger.info("[pos-entrada] efeitos pulados: mensagem do número interno de avisos", {
      organizationId: entry.organizationId,
      origem: entry.origem,
    });
    return;
  }

  await applyOptOut(admin, entry);
  await applyWithoutInterestOfProspecting(admin, entry);

  const noteOfSearch = await capturarRespostaDeSatisfacao(admin, {
    organizationId: entry.organizationId,
    conversationId: entry.conversationId,
    texto: entry.texto,
    messageId: entry.messageId,
    enviadaEm: new Date(),
  });
  if (noteOfSearch.capturada) {
    const reclosed = await releaseOnClosureAfterOfNote(admin, entry);
    logger.info("[pos-entrada] nota da pesquisa de satisfação gravada", {
      organizationId: entry.organizationId,
      conversationId: entry.conversationId,
      nota: noteOfSearch.nota,
      reencerrada: reclosed,
    });
    await audit({
      action: "satisfacao.nota_recebida",
      organizationId: entry.organizationId,
      resourceType: "conversation",
      resourceId: entry.conversationId,
      requestId: entry.requestId ?? `satisfacao:${entry.conversationId}`,
      metadata: {
        pedido_id: noteOfSearch.pedidoId ?? null,
        message_id: entry.messageId,
        reencerrada: reclosed,
        actor_type: "system",
        actor_id: "pesquisa-de-satisfacao",
      },
    });
    return;
  }

  if (await isContactPersonal(admin, entry)) {
    logger.info("[pos-entrada] efeitos pulados: contato pessoal", {
      organizationId: entry.organizationId,
      origem: entry.origem,
    });
    return;
  }
  if (await divertedByModule(admin, entry)) return;

  const assignmentOfMessage = await storeSourceOfPage(admin, entry);
  await abrirDemanda(admin, entry, assignmentOfMessage);
  await evaluateCampaign(admin, entry);
  const signal = {
    organizationId: entry.organizationId,
    contactId: entry.contactId,
    messageId: entry.messageId,
    texto: entry.texto,
  };
  await acelerarFollowupDoInbound(admin, signal);
  await requestDispatchOfAgent(admin, entry);
  await drenarEventosDoInbound(admin, signal);
}

async function releaseOnClosureAfterOfNote(
  admin: Admin,
  entryLocal: EntradaDeMensagem,
): Promise<boolean> {
  if (!entryLocal.messageId) return false;
  try {
    const { data: conversation, error: errorOfConversation } = await admin
      .from("conversations")
      .select("status, service_revision, current_demanda_id")
      .eq("organization_id", entryLocal.organizationId)
      .eq("id", entryLocal.conversationId)
      .maybeSingle();
    if (errorOfConversation || !conversation) return false;
    const c = conversation as { status: string; service_revision: number; current_demanda_id: string | null };
    if (["closed", "resolved", "archived"].includes(c.status)) return false;

    const { data: ofEpisode, error: errorOfEpisode } = await admin
      .from("messages")
      .select("id")
      .eq("organization_id", entryLocal.organizationId)
      .eq("conversation_id", entryLocal.conversationId)
      .eq("service_revision", c.service_revision)
      .limit(2);
    if (errorOfEpisode) return false;
    const ids = ((ofEpisode ?? []) as Array<{ id: string }>).map((m) => m.id);
    if (ids.length !== 1 || ids[0] !== entryLocal.messageId) return false;

    const { error: errorOnClose } = await admin.rpc("fn_service_status", {
      p_org: entryLocal.organizationId,
      p_conversation: entryLocal.conversationId,
      p_status: "closed",
      p_expected: c.service_revision,
    });
    if (errorOnClose) {
      logger.warn("[pos-entrada] a conversa reaberta pela nota não voltou a ser encerrada", {
        organization_id: entryLocal.organizationId,
        conversation_id: entryLocal.conversationId,
        code: errorOnClose.code,
        detail: errorOnClose.message.slice(0, 160),
      });
      return false;
    }

    if (c.current_demanda_id) await closeRequestOpenByNote(admin, entryLocal, c.current_demanda_id);
    return true;
  } catch (err) {
    logger.error("[pos-entrada] reencerrar depois da nota falhou (a conversa segue aberta)", {
      organization_id: entryLocal.organizationId,
      conversation_id: entryLocal.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

async function closeRequestOpenByNote(
  admin: Admin,
  entryLocal2: EntradaDeMensagem,
  requestIdLocal: string,
): Promise<void> {
  const { data: request } = await admin
    .from("demandas")
    .select("id, revision, fechada_em")
    .eq("organization_id", entryLocal2.organizationId)
    .eq("id", requestIdLocal)
    .maybeSingle();
  const d = request as { id: string; revision: number; fechada_em: string | null } | null;
  if (!d || d.fechada_em !== null) return;
  const { error } = await admin.rpc("fn_demanda_encerrar", {
    p_org: entryLocal2.organizationId,
    p_demanda: d.id,
    p_expected: d.revision,
    p_desfecho: "nao_procede",
    p_actor: null as unknown as string,
  });
  if (error) {
    logger.warn("[pos-entrada] a demanda aberta pela nota não foi encerrada", {
      organization_id: entryLocal2.organizationId,
      conversation_id: entryLocal2.conversationId,
      demanda_id: d.id,
      detail: error.message.slice(0, 160),
    });
    return;
  }
  await audit({
    action: "demanda.encerrada",
    organizationId: entryLocal2.organizationId,
    resourceType: "demanda",
    resourceId: d.id,
    requestId: entryLocal2.requestId ?? `satisfacao:${entryLocal2.conversationId}`,
    metadata: {
      desfecho: "nao_procede",
      motivo: "nota_da_pesquisa_de_satisfacao",
      contact_id: entryLocal2.contactId,
      actor_type: "system",
      actor_id: "pesquisa-de-satisfacao",
    },
  });
}

async function divertedByModule(admin: Admin, entryLocal3: EntradaDeMensagem): Promise<boolean> {
  try {
    const deviation = await moduloQueAssumeAEntrada(admin, {
      organizationId: entryLocal3.organizationId,
      conversationId: entryLocal3.conversationId,
      contactId: entryLocal3.contactId,
      messageId: entryLocal3.messageId,
      texto: entryLocal3.texto,
    });
    if (!deviation) return false;

    logger.info("[pos-entrada] efeitos pulados: um módulo opcional assumiu a mensagem", {
      organization_id: entryLocal3.organizationId,
      conversation_id: entryLocal3.conversationId,
      origem: entryLocal3.origem,
      modulo: deviation.modulo,
      motivo: deviation.motivo,
    });
    return true;
  } catch (err) {
    logger.error("[pos-entrada] desvio por módulo falhou (a mensagem entra assim mesmo)", {
      organization_id: entryLocal3.organizationId,
      conversation_id: entryLocal3.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

export type EntradaDaRecuperacao = EntradaDeMensagem & {
  enviadaEm: string;
  previa: string;
  optOutJaTratado?: boolean;
};

export async function aplicarEfeitosDaRecuperacao(
  admin: Admin,
  entryLocal4: EntradaDaRecuperacao,
): Promise<void> {
  try {
    if (await ehContatoDoNumeroInterno(admin as unknown as SupabaseClient, entryLocal4.organizationId, entryLocal4.contactId)) {
      return;
    }
    const deactivatedItems = await idsDosCanaisDesativados(admin as unknown as SupabaseClient, entryLocal4.organizationId);
    if (deactivatedItems.includes(entryLocal4.channelSessionId)) {
      logger.info("pos-entrada: recuperação pulada — canal desativado", {
        organization_id: entryLocal4.organizationId,
        origem: entryLocal4.origem,
      });
      return;
    }

    if (!entryLocal4.optOutJaTratado) {
      await stepOfRecovery("opt-out", () => applyOptOut(admin, entryLocal4), entryLocal4);
    }
    await stepOfRecovery(
      "sem-interesse",
      () => applyWithoutInterestOfProspecting(admin, entryLocal4),
      entryLocal4,
    );
    if (await isContactPersonal(admin, entryLocal4)) {
      logger.info("pos-entrada: recuperação pulada — contato pessoal", {
        organization_id: entryLocal4.organizationId,
        origem: entryLocal4.origem,
      });
      return;
    }
    await stepOfRecovery("campanha", () => evaluateCampaign(admin, entryLocal4), entryLocal4);

    await stepOfRecovery(
      "follow-up",
      async () => {
        const event: EventRow = {
          id: entryLocal4.requestId ?? `recuperacao:${entryLocal4.conversationId}:${entryLocal4.enviadaEm}`,
          organization_id: entryLocal4.organizationId,
          event_type: "message.received",
          entity_kind: "message",
          entity_id: null,
          payload: {
            message_id: null,
            conversation_id: entryLocal4.conversationId,
            contact_id: entryLocal4.contactId,
            direction: "inbound",
            channel_session_id: entryLocal4.channelSessionId,
            body_preview: entryLocal4.texto ? entryLocal4.texto.slice(0, 280) : null,
            sent_at: entryLocal4.enviadaEm,
          },
          metadata: { source: entryLocal4.origem },
          consumed_by: [],
          attempts: 0,
          created_at: entryLocal4.enviadaEm,
        };
        await applyReactivityEvent(
          createSupabaseReactivityClient(admin as unknown as SupabaseClient),
          () => new Date(),
          event,
          { semAcordar: true },
        );
      },
      entryLocal4,
    );
    await stepOfRecovery(
      "resposta-de-campanha",
      () =>
        aplicarRespostaNaCampanha(admin as unknown as SupabaseClient, {
          organizationId: entryLocal4.organizationId,
          contactId: entryLocal4.contactId,
          recebidoEm: new Date(entryLocal4.enviadaEm),
        }),
      entryLocal4,
    );
    await stepOfRecovery(
      "conversa",
      async () => {
        const { data } = await admin
          .from("conversations")
          .select("last_message_at")
          .eq("organization_id", entryLocal4.organizationId)
          .eq("id", entryLocal4.conversationId)
          .maybeSingle();
        const last = (data as { last_message_at?: string | null } | null)?.last_message_at;
        if (last && Date.parse(last) >= Date.parse(entryLocal4.enviadaEm)) return;
        await marcarConversaComMensagem(admin as unknown as SupabaseClient, {
          organizationId: entryLocal4.organizationId,
          conversationId: entryLocal4.conversationId,
          direction: "inbound",
          preview: entryLocal4.previa,
          at: entryLocal4.enviadaEm,
          canal: "waha",
        });
      },
      entryLocal4,
    );
  } catch (err) {
    logger.warn("pos-entrada: efeitos da recuperação falharam (a mensagem já está gravada)", {
      organization_id: entryLocal4.organizationId,
      conversation_id: entryLocal4.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

async function stepOfRecovery(
  name: string,
  effect: () => Promise<unknown>,
  entryLocal5: EntradaDeMensagem,
): Promise<void> {
  try {
    await effect();
  } catch (err) {
    logger.warn(`pos-entrada: efeito da recuperação falhou (${name}); os demais seguem`, {
      organization_id: entryLocal5.organizationId,
      conversation_id: entryLocal5.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

async function evaluateCampaign(admin: Admin, entryLocal6: EntradaDeMensagem): Promise<void> {
  if (!entryLocal6.texto || entryLocal6.texto.trim() === "") return;
  try {
    const { data: sess } = await admin
      .from("channel_sessions")
      .select("metadata")
      .eq("organization_id", entryLocal6.organizationId)
      .eq("id", entryLocal6.channelSessionId)
      .maybeSingle();
    const gate = (sess?.metadata as Record<string, unknown> | null)?.ai_gate;
    if (gate !== "allowlist") return;

    const { data: contact } = await admin
      .from("contacts")
      .select("ai_authorized_at")
      .eq("organization_id", entryLocal6.organizationId)
      .eq("id", entryLocal6.contactId)
      .maybeSingle();
    if (contact?.ai_authorized_at != null) return;

    const { data: org } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", entryLocal6.organizationId)
      .maybeSingle();
    const campaigns = lerCampanhas(org?.settings ?? null);
    const matched = casarCampanha(entryLocal6.texto, campaigns, entryLocal6.channelSessionId);
    if (matched === null) return;

    await autorizarContatoParaIA(admin, {
      organizationId: entryLocal6.organizationId,
      contactId: entryLocal6.contactId,
      reason: `campanha:${matched.id}`,
      apenasSeNaoAutorizado: true,
    });
    logger.info("pos-entrada: contato autorizado para IA por campanha", {
      organization_id: entryLocal6.organizationId,
      conversation_id: entryLocal6.conversationId,
      campanha: matched.id,
    });
  } catch (err) {
    logger.warn("pos-entrada: avaliação de campanha falhou (o despacho segue)", {
      organization_id: entryLocal6.organizationId,
      conversation_id: entryLocal6.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

async function isContactPersonal(admin: Admin, entryLocal7: EntradaDeMensagem): Promise<boolean> {
  try {
    const { pessoal: personal, erro: errorLocal } = await lerPessoalDoContato(admin, {
      organizationId: entryLocal7.organizationId,
      contactId: entryLocal7.contactId,
    });
    if (errorLocal) {
      logger.warn("pos-entrada: leitura de is_personal falhou (os efeitos seguem)", {
        organization_id: entryLocal7.organizationId,
        contact_id: entryLocal7.contactId,
        detail: errorLocal,
      });
    }
    return personal;
  } catch (err) {
    logger.warn("pos-entrada: leitura de is_personal falhou (os efeitos seguem)", {
      organization_id: entryLocal7.organizationId,
      contact_id: entryLocal7.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

async function applyWithoutInterestOfProspecting(admin: Admin, entryLocal8: EntradaDeMensagem): Promise<void> {
  if (ehPedidoDeOptOut(entryLocal8.texto)) return;
  const response = classificarSemInteresse(entryLocal8.texto);
  if (!response) return;
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("metadata, assigned_to_user_id")
      .eq("organization_id", entryLocal8.organizationId)
      .eq("id", entryLocal8.conversationId)
      .maybeSingle();
    if (error) {
      logger.warn("pos-entrada: conversa não lida para o 'sem interesse' (nada gravado)", {
        organization_id: entryLocal8.organizationId,
        conversation_id: entryLocal8.conversationId,
        detail: error.message.slice(0, 160),
      });
      return;
    }
    const conversationLocal = data as { metadata?: unknown; assigned_to_user_id?: string | null } | null;
    const campaignId = campanhaDeProspeccaoDaConversa(conversationLocal?.metadata);
    if (!campaignId) return;

    const window = await lerJanelaDaProspeccao(
      admin as unknown as SupabaseClient,
      entryLocal8.organizationId,
      entryLocal8.contactId,
    );
    if (!window) {
      logger.warn("pos-entrada: janela da prospecção não lida para o 'sem interesse' (nada gravado)", {
        organization_id: entryLocal8.organizationId,
        conversation_id: entryLocal8.conversationId,
      });
      return;
    }
    if (!dentroDaJanelaDaProspeccao(window, Date.now())) {
      logger.info("pos-entrada: 'sem interesse' fora da janela da prospecção (nada gravado)", {
        organization_id: entryLocal8.organizationId,
        conversation_id: entryLocal8.conversationId,
        resposta: response,
      });
      return;
    }

    if (response === "adiamento") {
      const task = await criarTarefaDeRetomada(portaDaAplicacao(), {
        organizationId: entryLocal8.organizationId,
        contactId: entryLocal8.contactId,
        texto: entryLocal8.texto ?? "",
        negocio: window.negocioAberto,
        atendenteDaConversa: conversationLocal?.assigned_to_user_id ?? null,
        requestId: entryLocal8.requestId ?? `adiamento:${entryLocal8.conversationId}`,
      });
      const closedFollowups = await encerrarFollowupsDaProspeccao(admin as unknown as SupabaseClient, {
        organizationId: entryLocal8.organizationId,
        contactId: entryLocal8.contactId,
        conversationId: entryLocal8.conversationId,
      });
      const fields = {
        organization_id: entryLocal8.organizationId,
        conversation_id: entryLocal8.conversationId,
        followups_encerrados: closedFollowups,
        ...(task.criada ? { task_id: task.tarefaId } : { motivo: task.motivo }),
      };
      if (!task.criada && task.motivo === "falha")
        logger.error("pos-entrada: adiamento na prospecção sem tarefa de retomada", { ...fields, detail: task.erro });
      else logger.info("pos-entrada: adiamento na conversa de prospecção — tarefa de retomada", fields);
      return;
    }

    const r = await registrarSemInteresse(admin as unknown as SupabaseClient, {
      organizationId: entryLocal8.organizationId,
      contactId: entryLocal8.contactId,
      origem: "conversa_de_prospeccao",
      actor: ACTOR_OF_OPT_OUT,
      requestId: entryLocal8.requestId ?? `sem-interesse:${entryLocal8.conversationId}`,
      conversationId: entryLocal8.conversationId,
      campanhaId: campaignId,
    });
    logger.info("pos-entrada: 'sem interesse' na conversa de prospecção", {
      organization_id: entryLocal8.organizationId,
      conversation_id: entryLocal8.conversationId,
      origem: entryLocal8.origem,
      gravado: r.gravado,
      ...(r.gravado ? {} : { motivo: r.motivo }),
      ...("negociosFechados" in r
        ? { negocios_fechados: r.negociosFechados, followups_encerrados: r.followupsEncerrados }
        : {}),
    });
  } catch (err) {
    logger.error("pos-entrada: 'sem interesse' NAO gravado — o contato segue elegível a ofertas", {
      organization_id: entryLocal8.organizationId,
      conversation_id: entryLocal8.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

type RequestOfOutput = Pick<EntradaDeMensagem, "organizationId" | "contactId" | "texto" | "requestId" | "origem"> & {
  conversationId: string | null;
};

export async function aplicarOptOutPendente(admin: Admin, requestLocal: RequestOfOutput): Promise<void> {
  if (!ehPedidoDeOptOut(requestLocal.texto)) return;
  if (await ehContatoDoNumeroInterno(admin, requestLocal.organizationId, requestLocal.contactId)) return;
  const { data, error } = await admin
    .from("contacts")
    .select("is_blocked")
    .eq("organization_id", requestLocal.organizationId)
    .eq("id", requestLocal.contactId)
    .maybeSingle();
  if (error) throw new Error(`opt-out not checked: ${error.message}`);
  if (!data || data.is_blocked) return;
  if (!(await applyOptOut(admin, requestLocal))) throw new Error("opt-out not saved");
}

async function applyOptOut(admin: Admin, entryLocal9: RequestOfOutput): Promise<boolean> {
  if (!ehPedidoDeOptOut(entryLocal9.texto)) return true;

  try {
    const nowLocal = new Date().toISOString();
    const { error } = await admin
      .from("contacts")
      .update({ is_blocked: true, blocked_reason: "stop_keyword", blocked_at: nowLocal })
      .eq("organization_id", entryLocal9.organizationId)
      .eq("id", entryLocal9.contactId);

    if (error) {
      logger.error("pos-entrada: opt-out NAO gravado — o contato segue recebendo", {
        organization_id: entryLocal9.organizationId,
        contact_id: entryLocal9.contactId,
        origem: entryLocal9.origem,
        detail: error.message.slice(0, 160),
      });
      return false;
    }

    await audit({
      action: "contact.blocked",
      organizationId: entryLocal9.organizationId,
      resourceType: "contact",
      requestId: entryLocal9.requestId,
      metadata: { reason: "stop_keyword", contact_id: entryLocal9.contactId, origem: entryLocal9.origem },
    });
  } catch (err) {
    logger.error("pos-entrada: opt-out NAO gravado — o contato segue recebendo", {
      organization_id: entryLocal9.organizationId,
      contact_id: entryLocal9.contactId,
      origem: entryLocal9.origem,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }

  await closeDealsOpenItemsOfWhoRequestedStop(admin, entryLocal9);
  await closeRequestsOpenOfWhoRequestedStop(admin, entryLocal9);
  return true;
}

const REASON_OF_LOSS_BY_OPT_OUT = "opted_out_of_messages" satisfies CanonicalLostReason;

const OUTCOME_OF_REQUEST_BY_OPT_OUT = "encerrada_pelo_cliente" as const;

const ACTOR_OF_OPT_OUT = { type: "webhook_source", id: "canal-inbound" } as const;

async function closeDealsOpenItemsOfWhoRequestedStop(
  admin: Admin,
  entryLocal10: RequestOfOutput,
): Promise<void> {
  try {
    const { data, error } = await admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", entryLocal10.organizationId)
      .eq("contact_id", entryLocal10.contactId)
      .eq("status", "open");
    if (error) {
      logger.warn("pos-entrada: negócios do contato que pediu para parar não lidos", {
        organization_id: entryLocal10.organizationId,
        contact_id: entryLocal10.contactId,
        detail: error.message.slice(0, 160),
      });
      return;
    }
    for (const lead of (data ?? []) as Array<{ id: string }>) {
      try {
        await encerraDemanda(
          admin,
          {
            organization_id: entryLocal10.organizationId,
            actor: ACTOR_OF_OPT_OUT,
            requestId: entryLocal10.requestId ?? `opt-out:${entryLocal10.conversationId}`,
          },
          {
            leadId: lead.id,
            desfecho: "lost",
            motivo: REASON_OF_LOSS_BY_OPT_OUT,
            razaoNaTimeline: "The customer asked not to receive any more messages",
            payloadNaTimeline: { conversation_id: entryLocal10.conversationId },
          },
        );
      } catch (err) {
        logger.warn("pos-entrada: negócio de quem pediu para parar não foi fechado", {
          organization_id: entryLocal10.organizationId,
          contact_id: entryLocal10.contactId,
          lead_id: lead.id,
          detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
        });
      }
    }
  } catch (err) {
    logger.warn("pos-entrada: fechamento dos negócios de quem pediu para parar falhou", {
      organization_id: entryLocal10.organizationId,
      contact_id: entryLocal10.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

async function closeRequestsOpenOfWhoRequestedStop(
  admin: Admin,
  entryLocal11: RequestOfOutput,
): Promise<void> {
  try {
    const { data, error } = await admin
      .from("demandas")
      .select("id, revision")
      .eq("organization_id", entryLocal11.organizationId)
      .eq("contact_id", entryLocal11.contactId)
      .is("fechada_em", null);
    if (error) {
      logger.warn("pos-entrada: demandas do contato que pediu para parar não lidas", {
        organization_id: entryLocal11.organizationId,
        contact_id: entryLocal11.contactId,
        detail: error.message.slice(0, 160),
      });
      return;
    }
    for (const requestLocal2 of (data ?? []) as Array<{ id: string; revision: number }>) {
      try {
        const { error: closesError } = await admin.rpc("fn_demanda_encerrar", {
          p_org: entryLocal11.organizationId,
          p_demanda: requestLocal2.id,
          p_expected: requestLocal2.revision,
          p_desfecho: OUTCOME_OF_REQUEST_BY_OPT_OUT,
          p_actor: null as unknown as string,
        });
        if (closesError) {
          logger.warn("pos-entrada: demanda de quem pediu para parar não encerrada", {
            organization_id: entryLocal11.organizationId,
            contact_id: entryLocal11.contactId,
            demanda_id: requestLocal2.id,
            detail: closesError.message.slice(0, 160),
          });
          continue;
        }
        await audit({
          action: "demanda.encerrada",
          organizationId: entryLocal11.organizationId,
          resourceType: "demanda",
          resourceId: requestLocal2.id,
          requestId: entryLocal11.requestId ?? `opt-out:${entryLocal11.conversationId}`,
          metadata: {
            desfecho: OUTCOME_OF_REQUEST_BY_OPT_OUT,
            contact_id: entryLocal11.contactId,
            actor_type: ACTOR_OF_OPT_OUT.type,
            actor_id: ACTOR_OF_OPT_OUT.id,
          },
        });
      } catch (err) {
        logger.warn("pos-entrada: demanda de quem pediu para parar não encerrada", {
          organization_id: entryLocal11.organizationId,
          contact_id: entryLocal11.contactId,
          demanda_id: requestLocal2.id,
          detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
        });
      }
    }
  } catch (err) {
    logger.warn("pos-entrada: encerramento das demandas de quem pediu para parar falhou", {
      organization_id: entryLocal11.organizationId,
      contact_id: entryLocal11.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

async function abrirDemanda(
  admin: Admin,
  entryLocal12: EntradaDeMensagem,
  assignmentOfMessageLocal?: AtribuicaoDeAnuncio | void,
): Promise<void> {
  // Sem ID retornado pelo INSERT, ainda tentamos abrir a demanda pelo caminho
  // legado. A prova CTWA exige um ID persistido e não nasce desta alternativa.
  try {
    const birth = await garantirLeadDaConversa(admin, {
      organizationId: entryLocal12.organizationId,
      contactId: entryLocal12.contactId,
      conversationId: entryLocal12.conversationId,
      messageId: entryLocal12.messageId,
      nomeDoContato: entryLocal12.nomeDoContato,
      origem: origemDoNegocioPeloCanal(entryLocal12.canal),
      ...(assignmentOfMessageLocal ? { atribuicaoDaMensagem: assignmentOfMessageLocal } : {}),
    });

    logger.info(birth.criado ? "pos-entrada: lead criado" : "pos-entrada: lead nao criado", {
      organization_id: entryLocal12.organizationId,
      conversation_id: entryLocal12.conversationId,
      origem: entryLocal12.origem,
      ...(birth.criado ? { lead_id: birth.leadId } : { motivo: birth.motivo }),
    });
  } catch (err) {
    logger.error("pos-entrada: nascimento do lead falhou (a mensagem entra assim mesmo)", {
      organization_id: entryLocal12.organizationId,
      conversation_id: entryLocal12.conversationId,
      origem: entryLocal12.origem,
      error: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }
}

async function requestDispatchOfAgent(admin: Admin, entryLocal13: EntradaDeMensagem): Promise<void> {
  if (!entryLocal13.messageId) return;

  try {
    const idsOff = await idsDosCanaisDesativados(admin, entryLocal13.organizationId);
    if (idsOff.includes(entryLocal13.channelSessionId)) {
      logger.info("pos-entrada: canal desativado — despacho pulado", {
        organization_id: entryLocal13.organizationId,
        conversation_id: entryLocal13.conversationId,
        origem: entryLocal13.origem,
      });
      return;
    }
  } catch (err) {
    logger.warn("pos-entrada: leitura de canais desativados falhou — despachando", {
      organization_id: entryLocal13.organizationId,
      detail: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }

  const { error } = await admin.rpc("emit_event" as never, {
    p_event_type: "ai_agent.dispatch_requested",
    p_entity_kind: "message",
    p_entity_id: entryLocal13.messageId,
    p_payload: {
      organization_id: entryLocal13.organizationId,
      conversation_id: entryLocal13.conversationId,
      contact_id: entryLocal13.contactId,
      channel_session_id: entryLocal13.channelSessionId,
      inbound_message_id: entryLocal13.messageId,
    },
    p_metadata: { source: entryLocal13.origem, request_id: entryLocal13.requestId },
    p_organization_id: entryLocal13.organizationId,
  } as never);

  if (error) {
    logger.warn("pos-entrada: emit ai_agent.dispatch_requested falhou", {
      organization_id: entryLocal13.organizationId,
      message_id: entryLocal13.messageId,
      origem: entryLocal13.origem,
      detail: error.message.slice(0, 160),
    });
  }
}

async function storeSourceOfPage(
  admin: Admin,
  entryLocal14: EntradaDeMensagem,
): Promise<AtribuicaoDeAnuncio | void> {
  if ((!entryLocal14.canal || entryLocal14.canal === "whatsapp") && PADRAO_DO_REF.test(entryLocal14.texto ?? "")) {
    try {
      const assignment = await extrairEEstamparAtribuicaoGoogle(
        admin, entryLocal14.organizationId, entryLocal14.contactId, entryLocal14.texto,
      );
      if (assignment) return assignment;
    } catch (errorLocal2) {
      logger.error("pos-entrada: atribuição do clique falhou (a mensagem entra assim mesmo)", {
        contactId: entryLocal14.contactId,
        error: errorLocal2 instanceof Error ? errorLocal2.message.slice(0, 160) : "desconhecido",
      });
    }
  }
  const found = extrairOrigemDaPagina(entryLocal14.texto);
  const ref = found ? null : (PADRAO_DO_REF.exec(entryLocal14.texto ?? "")?.[1] ?? null);
  if (!found && !ref) {
    await casarOrigemPorHorario(admin, entryLocal14);
    return;
  }

  try {
    if (
      !(await ehAPrimeiraMensagemDoContato(
        admin,
        entryLocal14.organizationId,
        entryLocal14.contactId,
        entryLocal14.messageId,
      ))
    ) {
      logger.info("pos-entrada: código de origem fora da primeira mensagem (ignorado)", {
        contactId: entryLocal14.contactId,
        messageId: entryLocal14.messageId,
      });
      return;
    }

    const utm = found
      ? found.utm
      : ref
        ? (await casarClickRef(admin, entryLocal14.organizationId, ref, entryLocal14.contactId))?.utm
        : undefined;
    if (!utm) {
      logger.warn("pos-entrada: ref da página não casou (a mensagem entra assim mesmo)", {
        contactId: entryLocal14.contactId,
      });
      return;
    }

    const sourceLocal = { utm, capturadaEm: new Date().toISOString() };

    const saved = await estamparOrigemDaPagina(admin, entryLocal14.organizationId, entryLocal14.contactId, sourceLocal);
    if (!saved) {
      logger.warn("pos-entrada: origem da página NÃO gravada (a mensagem entra assim mesmo)", {
        contactId: entryLocal14.contactId,
        utm_source: sourceLocal.utm.utm_source ?? null,
      });
      return;
    }
    logger.info("pos-entrada: origem da página gravada", {
      contactId: entryLocal14.contactId,
      utm: Object.keys(sourceLocal.utm),
    });
  } catch (errorLocal3) {
    logger.error("pos-entrada: origem da página falhou (a mensagem entra assim mesmo)", {
      contactId: entryLocal14.contactId,
      error: errorLocal3 instanceof Error ? errorLocal3.message.slice(0, 160) : String(errorLocal3).slice(0, 160),
    });
  }
}
