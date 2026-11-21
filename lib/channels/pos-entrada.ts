/** OS EFEITOS QUE TRANSFORMAM UMA MENSAGEM EM TRABALHO. */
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

/** Quem pediu para sair, sai — mas quem só usou a palavra, não. */

export interface EntradaDeMensagem {
  organizationId: string;
  contactId: string;
  conversationId: string;
  /** `null` quando a linha não nasceu agora (reentrega). */
  messageId: string | null;
  channelSessionId: string;
  /** O texto que o cliente escreveu — é onde se procura o pedido de saída. */
  texto: string | null;
  /** Nome exibido pelo canal, quando houver. Serve para batizar o card novo. */
  nomeDoContato: string | null;
  /** Correlaciona a linha de auditoria com a request que a originou. */
  requestId?: string;
  /** Rótulo da origem, só para `metadata` e log. */
  origem: string;
  /**
   * O valor de `conversations.channel` desta conversa (`instagram`,
   * `facebook`…). Ausente quer dizer WhatsApp.
   */
  canal?: string;
}

/** Roda os três efeitos, em ordem, para uma mensagem de ENTRADA recém-gravada. */
export async function aplicarEfeitosPosEntrada(
  admin: Admin,
  entrada: EntradaDeMensagem,
): Promise<void> {
  // Os ingestores cortam o número interno de avisos ANTES de `upsertContact`,
  // que é o que importa (é o INSERT da conversa que dispara o rodízio).
  if (await ehContatoDoNumeroInterno(admin, entrada.organizationId, entrada.contactId)) {
    logger.info("[pos-entrada] efeitos pulados: mensagem do número interno de avisos", {
      organizationId: entrada.organizationId,
      origem: entrada.origem,
    });
    return;
  }

  await aplicarOptOut(admin, entrada);
  // "Não tenho interesse" na conversa de PROSPECÇÃO vira recusa de marketing (D3).
  // Depois do PARAR (que, quando casa, já cobre tudo) e ANTES do lead:
  await aplicarSemInteresseDaProspeccao(admin, entrada);

  // A resposta do cliente à pergunta de 1 a 5 chega por AQUI, pelo caminho
  // normal do WhatsApp — não existe segundo webhook nem número dedicado.
  const notaDaPesquisa = await capturarRespostaDeSatisfacao(admin, {
    organizationId: entrada.organizationId,
    conversationId: entrada.conversationId,
    texto: entrada.texto,
    messageId: entrada.messageId,
    enviadaEm: new Date(),
  });
  if (notaDaPesquisa.capturada) {
    const reencerrada = await devolverAoEncerramentoDepoisDaNota(admin, entrada);
    logger.info("[pos-entrada] nota da pesquisa de satisfação gravada", {
      organizationId: entrada.organizationId,
      conversationId: entrada.conversationId,
      nota: notaDaPesquisa.nota,
      reencerrada,
    });
    await audit({
      action: "satisfacao.nota_recebida",
      organizationId: entrada.organizationId,
      resourceType: "conversation",
      resourceId: entrada.conversationId,
      requestId: entrada.requestId ?? `satisfacao:${entrada.conversationId}`,
      metadata: {
        pedido_id: notaDaPesquisa.pedidoId ?? null,
        message_id: entrada.messageId,
        reencerrada,
        actor_type: "system",
        actor_id: "pesquisa-de-satisfacao",
      },
    });
    return;
  }

  // Contato pessoal (spec 21, etapa 6): a mensagem já está gravada, com o
  // carimbo de não-lida que o ingest gravou — mas NADA nasce dela:
  if (await ehContatoPessoal(admin, entrada)) {
    logger.info("[pos-entrada] efeitos pulados: contato pessoal", {
      organizationId: entrada.organizationId,
      origem: entrada.origem,
    });
    return;
  }
  // É o último instante em que dá para não criar o card. Módulo desligado (ou
  // mensagem que não é dele) devolve `null`, e tudo abaixo roda como sempre.
  if (await desviadaPorModulo(admin, entrada)) return;

  const atribuicaoDaMensagem = await guardarOrigemDaPagina(admin, entrada);
  await abrirDemanda(admin, entrada, atribuicaoDaMensagem);
  await avaliarCampanha(admin, entrada);
  const sinal = {
    organizationId: entrada.organizationId,
    contactId: entrada.contactId,
    messageId: entrada.messageId,
    texto: entrada.texto,
  };
  // UMA VOZ: a resposta do cliente avança o follow-up DESTE contato antes de o
  // turno do agente ser pedido.
  await acelerarFollowupDoInbound(admin, sinal);
  await pedirDespachoDoAgente(admin, entrada);
  // O dreno do event_log vem DEPOIS do despacho: nenhum handler dele decide se
  // o agente fala (o "cliente voltou" é previsto por `deveCederTurnoAoRetorno` …
  await drenarEventosDoInbound(admin, sinal);
}

/** #4023 · A NOTA NÃO REABRE O ATENDIMENTO. */
async function devolverAoEncerramentoDepoisDaNota(
  admin: Admin,
  entrada: EntradaDeMensagem,
): Promise<boolean> {
  if (!entrada.messageId) return false;
  try {
    const { data: conversa, error: erroDaConversa } = await admin
      .from("conversations")
      .select("status, service_revision, current_demanda_id")
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.conversationId)
      .maybeSingle();
    if (erroDaConversa || !conversa) return false;
    const c = conversa as { status: string; service_revision: number; current_demanda_id: string | null };
    if (["closed", "resolved", "archived"].includes(c.status)) return false;

    const { data: doEpisodio, error: erroDoEpisodio } = await admin
      .from("messages")
      .select("id")
      .eq("organization_id", entrada.organizationId)
      .eq("conversation_id", entrada.conversationId)
      .eq("service_revision", c.service_revision)
      .limit(2);
    if (erroDoEpisodio) return false;
    const ids = ((doEpisodio ?? []) as Array<{ id: string }>).map((m) => m.id);
    if (ids.length !== 1 || ids[0] !== entrada.messageId) return false;

    const { error: erroAoEncerrar } = await admin.rpc("fn_service_status", {
      p_org: entrada.organizationId,
      p_conversation: entrada.conversationId,
      p_status: "closed",
      p_expected: c.service_revision,
    });
    if (erroAoEncerrar) {
      logger.warn("[pos-entrada] a conversa reaberta pela nota não voltou a ser encerrada", {
        organization_id: entrada.organizationId,
        conversation_id: entrada.conversationId,
        code: erroAoEncerrar.code,
        detail: erroAoEncerrar.message.slice(0, 160),
      });
      return false;
    }

    if (c.current_demanda_id) await encerrarDemandaAbertaPelaNota(admin, entrada, c.current_demanda_id);
    return true;
  } catch (err) {
    logger.error("[pos-entrada] reencerrar depois da nota falhou (a conversa segue aberta)", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

/** A demanda que a nota abriu fecha pela porta do botão "encerrar" (`fn_demanda_encerrar`). */
async function encerrarDemandaAbertaPelaNota(
  admin: Admin,
  entrada: EntradaDeMensagem,
  demandaId: string,
): Promise<void> {
  const { data: demanda } = await admin
    .from("demandas")
    .select("id, revision, fechada_em")
    .eq("organization_id", entrada.organizationId)
    .eq("id", demandaId)
    .maybeSingle();
  const d = demanda as { id: string; revision: number; fechada_em: string | null } | null;
  if (!d || d.fechada_em !== null) return;
  const { error } = await admin.rpc("fn_demanda_encerrar", {
    p_org: entrada.organizationId,
    p_demanda: d.id,
    p_expected: d.revision,
    p_desfecho: "nao_procede",
    // `null` = não foi uma pessoa (mesma regra do opt-out, abaixo).
    p_actor: null as unknown as string,
  });
  if (error) {
    logger.warn("[pos-entrada] a demanda aberta pela nota não foi encerrada", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      demanda_id: d.id,
      detail: error.message.slice(0, 160),
    });
    return;
  }
  await audit({
    action: "demanda.encerrada",
    organizationId: entrada.organizationId,
    resourceType: "demanda",
    resourceId: d.id,
    requestId: entrada.requestId ?? `satisfacao:${entrada.conversationId}`,
    metadata: {
      desfecho: "nao_procede",
      motivo: "nota_da_pesquisa_de_satisfacao",
      contact_id: entrada.contactId,
      actor_type: "system",
      actor_id: "pesquisa-de-satisfacao",
    },
  });
}

/** 2a · Algum módulo opcional assume esta mensagem? (`lib/modulos/desvios-da-entrada.ts`) */
async function desviadaPorModulo(admin: Admin, entrada: EntradaDeMensagem): Promise<boolean> {
  try {
    const desvio = await moduloQueAssumeAEntrada(admin, {
      organizationId: entrada.organizationId,
      conversationId: entrada.conversationId,
      contactId: entrada.contactId,
      messageId: entrada.messageId,
      texto: entrada.texto,
    });
    if (!desvio) return false;

    // O rastro de que a mensagem NÃO sumiu: um módulo a tratou, e é por isso
    // que não há card.
    logger.info("[pos-entrada] efeitos pulados: um módulo opcional assumiu a mensagem", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      origem: entrada.origem,
      modulo: desvio.modulo,
      motivo: desvio.motivo,
    });
    return true;
  } catch (err) {
    logger.error("[pos-entrada] desvio por módulo falhou (a mensagem entra assim mesmo)", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

/**
 * A mensagem recuperada de uma queda (Spec 32 §3): a entrada de `EntradaDeMensagem`
 * com o que o efeito de "o cliente respondeu" precisa de mais.
 */
export type EntradaDaRecuperacao = EntradaDeMensagem & {
  /** ISO da hora em que o cliente mandou a mensagem (vinda do acervo). */
  enviadaEm: string;
  /** A prévia que a conversa mostra na caixa (mesma regra do ao vivo). */
  previa: string;
  /** Quem chama já passou por `aplicarOptOutPendente`: repetir duplicaria a auditoria. */
  optOutJaTratado?: boolean;
};

/** Só os efeitos de "o cliente respondeu" da mensagem recuperada (Spec 32 §3). */
export async function aplicarEfeitosDaRecuperacao(
  admin: Admin,
  entrada: EntradaDaRecuperacao,
): Promise<void> {
  try {
    if (await ehContatoDoNumeroInterno(admin as unknown as SupabaseClient, entrada.organizationId, entrada.contactId)) {
      return;
    }
    const desativados = await idsDosCanaisDesativados(admin as unknown as SupabaseClient, entrada.organizationId);
    if (desativados.includes(entrada.channelSessionId)) {
      logger.info("pos-entrada: recuperação pulada — canal desativado", {
        organization_id: entrada.organizationId,
        origem: entrada.origem,
      });
      return;
    }

    if (!entrada.optOutJaTratado) {
      await passoDaRecuperacao("opt-out", () => aplicarOptOut(admin, entrada), entrada);
    }
    await passoDaRecuperacao(
      "sem-interesse",
      () => aplicarSemInteresseDaProspeccao(admin, entrada),
      entrada,
    );
    if (await ehContatoPessoal(admin, entrada)) {
      logger.info("pos-entrada: recuperação pulada — contato pessoal", {
        organization_id: entrada.organizationId,
        origem: entrada.origem,
      });
      return;
    }
    await passoDaRecuperacao("campanha", () => avaliarCampanha(admin, entrada), entrada);

    // Só a reatividade e o texto dos follow-ups: a mesma linha que o handler do
    // event_log recebe, montada aqui e nunca gravada.
    await passoDaRecuperacao(
      "follow-up",
      async () => {
        const evento: EventRow = {
          id: entrada.requestId ?? `recuperacao:${entrada.conversationId}:${entrada.enviadaEm}`,
          organization_id: entrada.organizationId,
          event_type: "message.received",
          entity_kind: "message",
          entity_id: null,
          payload: {
            message_id: null,
            conversation_id: entrada.conversationId,
            contact_id: entrada.contactId,
            direction: "inbound",
            channel_session_id: entrada.channelSessionId,
            body_preview: entrada.texto ? entrada.texto.slice(0, 280) : null,
            sent_at: entrada.enviadaEm,
          },
          metadata: { source: entrada.origem },
          consumed_by: [],
          attempts: 0,
          created_at: entrada.enviadaEm,
        };
        // A mensagem é de antes da volta: ela pode PARAR o fluxo que pede cancelamento na resposta,
        // mas nunca acordar a espera nem aplicar o texto como resposta (isso manda o próximo passo …
        await applyReactivityEvent(
          createSupabaseReactivityClient(admin as unknown as SupabaseClient),
          () => new Date(),
          evento,
          { semAcordar: true },
        );
      },
      entrada,
    );
    await passoDaRecuperacao(
      "resposta-de-campanha",
      () =>
        aplicarRespostaNaCampanha(admin as unknown as SupabaseClient, {
          organizationId: entrada.organizationId,
          contactId: entrada.contactId,
          recebidoEm: new Date(entrada.enviadaEm),
        }),
      entrada,
    );
    await passoDaRecuperacao(
      "conversa",
      async () => {
        // O carimbo da conversa só anda para a FRENTE: o que chegou ao vivo depois da volta já
        // marcou uma hora mais nova, e a RPC grava o que recebe, sem `greatest`.
        const { data } = await admin
          .from("conversations")
          .select("last_message_at")
          .eq("organization_id", entrada.organizationId)
          .eq("id", entrada.conversationId)
          .maybeSingle();
        const ultima = (data as { last_message_at?: string | null } | null)?.last_message_at;
        if (ultima && Date.parse(ultima) >= Date.parse(entrada.enviadaEm)) return;
        await marcarConversaComMensagem(admin as unknown as SupabaseClient, {
          organizationId: entrada.organizationId,
          conversationId: entrada.conversationId,
          direction: "inbound",
          preview: entrada.previa,
          at: entrada.enviadaEm,
          canal: "waha",
        });
      },
      entrada,
    );
  } catch (err) {
    logger.warn("pos-entrada: efeitos da recuperação falharam (a mensagem já está gravada)", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

/** Um efeito da recuperação: se falhar, registra e deixa os outros rodarem. */
async function passoDaRecuperacao(
  nome: string,
  efeito: () => Promise<unknown>,
  entrada: EntradaDeMensagem,
): Promise<void> {
  try {
    await efeito();
  } catch (err) {
    logger.warn(`pos-entrada: efeito da recuperação falhou (${nome}); os demais seguem`, {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

/** 2b · A mensagem casa uma campanha registrada? (caso 2 da elegibilidade) */
async function avaliarCampanha(admin: Admin, entrada: EntradaDeMensagem): Promise<void> {
  if (!entrada.texto || entrada.texto.trim() === "") return;
  try {
    const { data: sess } = await admin
      .from("channel_sessions")
      .select("metadata")
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.channelSessionId)
      .maybeSingle();
    const gate = (sess?.metadata as Record<string, unknown> | null)?.ai_gate;
    if (gate !== "allowlist") return;

    const { data: contato } = await admin
      .from("contacts")
      .select("ai_authorized_at")
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.contactId)
      .maybeSingle();
    if (contato?.ai_authorized_at != null) return; // já elegível — não reescreve a origem

    const { data: org } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", entrada.organizationId)
      .maybeSingle();
    const campanhas = lerCampanhas(org?.settings ?? null);
    const casada = casarCampanha(entrada.texto, campanhas, entrada.channelSessionId);
    if (casada === null) return;

    await autorizarContatoParaIA(admin, {
      organizationId: entrada.organizationId,
      contactId: entrada.contactId,
      reason: `campanha:${casada.id}`,
      apenasSeNaoAutorizado: true,
    });
    logger.info("pos-entrada: contato autorizado para IA por campanha", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      campanha: casada.id,
    });
  } catch (err) {
    logger.warn("pos-entrada: avaliação de campanha falhou (o despacho segue)", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

/** Contato marcado como pessoal (`contacts.is_personal`, spec 21). */
async function ehContatoPessoal(admin: Admin, entrada: EntradaDeMensagem): Promise<boolean> {
  try {
    const { pessoal, erro } = await lerPessoalDoContato(admin, {
      organizationId: entrada.organizationId,
      contactId: entrada.contactId,
    });
    if (erro) {
      logger.warn("pos-entrada: leitura de is_personal falhou (os efeitos seguem)", {
        organization_id: entrada.organizationId,
        contact_id: entrada.contactId,
        detail: erro,
      });
    }
    return pessoal;
  } catch (err) {
    logger.warn("pos-entrada: leitura de is_personal falhou (os efeitos seguem)", {
      organization_id: entrada.organizationId,
      contact_id: entrada.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return false;
  }
}

/** 1b · "Não tenho interesse" numa conversa de PROSPECÇÃO (decisão D3). */
async function aplicarSemInteresseDaProspeccao(admin: Admin, entrada: EntradaDeMensagem): Promise<void> {
  if (ehPedidoDeOptOut(entrada.texto)) return;
  const resposta = classificarSemInteresse(entrada.texto);
  if (!resposta) return;
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("metadata, assigned_to_user_id")
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.conversationId)
      .maybeSingle();
    if (error) {
      logger.warn("pos-entrada: conversa não lida para o 'sem interesse' (nada gravado)", {
        organization_id: entrada.organizationId,
        conversation_id: entrada.conversationId,
        detail: error.message.slice(0, 160),
      });
      return;
    }
    const conversa = data as { metadata?: unknown; assigned_to_user_id?: string | null } | null;
    const campanhaId = campanhaDeProspeccaoDaConversa(conversa?.metadata);
    if (!campanhaId) return;

    const janela = await lerJanelaDaProspeccao(
      admin as unknown as SupabaseClient,
      entrada.organizationId,
      entrada.contactId,
    );
    if (!janela) {
      logger.warn("pos-entrada: janela da prospecção não lida para o 'sem interesse' (nada gravado)", {
        organization_id: entrada.organizationId,
        conversation_id: entrada.conversationId,
      });
      return;
    }
    if (!dentroDaJanelaDaProspeccao(janela, Date.now())) {
      logger.info("pos-entrada: 'sem interesse' fora da janela da prospecção (nada gravado)", {
        organization_id: entrada.organizationId,
        conversation_id: entrada.conversationId,
        resposta,
      });
      return;
    }

    if (resposta === "adiamento") {
      const tarefa = await criarTarefaDeRetomada(portaDaAplicacao(), {
        organizationId: entrada.organizationId,
        contactId: entrada.contactId,
        texto: entrada.texto ?? "",
        negocio: janela.negocioAberto,
        atendenteDaConversa: conversa?.assigned_to_user_id ?? null,
        requestId: entrada.requestId ?? `adiamento:${entrada.conversationId}`,
      });
      const followupsEncerrados = await encerrarFollowupsDaProspeccao(admin as unknown as SupabaseClient, {
        organizationId: entrada.organizationId,
        contactId: entrada.contactId,
        conversationId: entrada.conversationId,
      });
      const campos = {
        organization_id: entrada.organizationId,
        conversation_id: entrada.conversationId,
        followups_encerrados: followupsEncerrados,
        ...(tarefa.criada ? { task_id: tarefa.tarefaId } : { motivo: tarefa.motivo }),
      };
      if (!tarefa.criada && tarefa.motivo === "falha")
        logger.error("pos-entrada: adiamento na prospecção sem tarefa de retomada", { ...campos, detail: tarefa.erro });
      else logger.info("pos-entrada: adiamento na conversa de prospecção — tarefa de retomada", campos);
      return;
    }

    const r = await registrarSemInteresse(admin as unknown as SupabaseClient, {
      organizationId: entrada.organizationId,
      contactId: entrada.contactId,
      origem: "conversa_de_prospeccao",
      actor: ATOR_DO_OPT_OUT,
      requestId: entrada.requestId ?? `sem-interesse:${entrada.conversationId}`,
      conversationId: entrada.conversationId,
      campanhaId,
    });
    logger.info("pos-entrada: 'sem interesse' na conversa de prospecção", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      origem: entrada.origem,
      gravado: r.gravado,
      ...(r.gravado ? {} : { motivo: r.motivo }),
      ...("negociosFechados" in r
        ? { negocios_fechados: r.negociosFechados, followups_encerrados: r.followupsEncerrados }
        : {}),
    });
  } catch (err) {
    logger.error("pos-entrada: 'sem interesse' NAO gravado — o contato segue elegível a ofertas", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

/** O que o opt-out precisa saber. A conversa falta quando a mensagem morreu antes de abrir uma. */
type PedidoDeSaida = Pick<EntradaDeMensagem, "organizationId" | "contactId" | "texto" | "requestId" | "origem"> & {
  conversationId: string | null;
};

/** O pedido de sair de uma entrada que a ingestão não vai terminar. */
export async function aplicarOptOutPendente(admin: Admin, pedido: PedidoDeSaida): Promise<void> {
  if (!ehPedidoDeOptOut(pedido.texto)) return;
  if (await ehContatoDoNumeroInterno(admin, pedido.organizationId, pedido.contactId)) return;
  const { data, error } = await admin
    .from("contacts")
    .select("is_blocked")
    .eq("organization_id", pedido.organizationId)
    .eq("id", pedido.contactId)
    .maybeSingle();
  if (error) throw new Error(`opt-out not checked: ${error.message}`);
  if (!data || data.is_blocked) return;
  if (!(await aplicarOptOut(admin, pedido))) throw new Error("opt-out not saved");
}

/** 1 · Quem pediu para sair, sai. */
async function aplicarOptOut(admin: Admin, entrada: PedidoDeSaida): Promise<boolean> {
  if (!ehPedidoDeOptOut(entrada.texto)) return true;

  try {
    const agora = new Date().toISOString();
    const { error } = await admin
      .from("contacts")
      .update({ is_blocked: true, blocked_reason: "stop_keyword", blocked_at: agora })
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.contactId);

    if (error) {
      // Falhar em silêncio aqui é o pior desfecho possível do arquivo inteiro:
      logger.error("pos-entrada: opt-out NAO gravado — o contato segue recebendo", {
        organization_id: entrada.organizationId,
        contact_id: entrada.contactId,
        origem: entrada.origem,
        detail: error.message.slice(0, 160),
      });
      return false;
    }

    await audit({
      action: "contact.blocked",
      organizationId: entrada.organizationId,
      resourceType: "contact",
      requestId: entrada.requestId,
      metadata: { reason: "stop_keyword", contact_id: entrada.contactId, origem: entrada.origem },
    });
  } catch (err) {
    logger.error("pos-entrada: opt-out NAO gravado — o contato segue recebendo", {
      organization_id: entrada.organizationId,
      contact_id: entrada.contactId,
      origem: entrada.origem,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    // Sem o bloqueio gravado não há o que fechar: o contato segue recebendo, e
    // fechar o negócio de quem o sistema não conseguiu proteger esconderia o …
    return false;
  }

  await fecharNegociosAbertosDeQuemPediuParar(admin, entrada);
  await encerrarDemandasAbertasDeQuemPediuParar(admin, entrada);
  return true;
}

/**
 * Motivo canônico de perda (`CANONICAL_LOST_REASONS`, migration 0513): "Pediu
 * para não receber mensagens".
 */
const MOTIVO_DA_PERDA_POR_OPT_OUT = "opted_out_of_messages" satisfies CanonicalLostReason;

/** O DESFECHO do opt-out nas DEMANDAS (issue #3288): `encerrada_pelo_cliente`. */
const DESFECHO_DA_DEMANDA_POR_OPT_OUT = "encerrada_pelo_cliente" as const;

/**
 * O ATOR de todo o caminho de opt-out: a mensagem chegou pelo canal e o produto
 * agiu — não foi uma pessoa.
 */
const ATOR_DO_OPT_OUT = { type: "webhook_source", id: "canal-inbound" } as const;

/**
 * Quem pediu para parar não é mais uma oportunidade: o negócio aberto dele vira
 * "Perdido — Pediu para não receber mensagens".
 */
async function fecharNegociosAbertosDeQuemPediuParar(
  admin: Admin,
  entrada: PedidoDeSaida,
): Promise<void> {
  try {
    const { data, error } = await admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", entrada.organizationId)
      .eq("contact_id", entrada.contactId)
      .eq("status", "open");
    if (error) {
      logger.warn("pos-entrada: negócios do contato que pediu para parar não lidos", {
        organization_id: entrada.organizationId,
        contact_id: entrada.contactId,
        detail: error.message.slice(0, 160),
      });
      return;
    }
    for (const lead of (data ?? []) as Array<{ id: string }>) {
      try {
        await encerraDemanda(
          admin,
          {
            organization_id: entrada.organizationId,
            // `webhook_source`, como o nascimento do lead: a mensagem chegou pelo
            // canal e o produto agiu — não foi uma pessoa.
            actor: ATOR_DO_OPT_OUT,
            requestId: entrada.requestId ?? `opt-out:${entrada.conversationId}`,
          },
          {
            leadId: lead.id,
            desfecho: "lost",
            motivo: MOTIVO_DA_PERDA_POR_OPT_OUT,
            razaoNaTimeline: "The customer asked not to receive any more messages",
            payloadNaTimeline: { conversation_id: entrada.conversationId },
          },
        );
      } catch (err) {
        logger.warn("pos-entrada: negócio de quem pediu para parar não foi fechado", {
          organization_id: entrada.organizationId,
          contact_id: entrada.contactId,
          lead_id: lead.id,
          detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
        });
      }
    }
  } catch (err) {
    logger.warn("pos-entrada: fechamento dos negócios de quem pediu para parar falhou", {
      organization_id: entrada.organizationId,
      contact_id: entrada.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

/** O opt-out TAMBÉM encerra as DEMANDAS ABERTAS do contato (issue #3288). */
async function encerrarDemandasAbertasDeQuemPediuParar(
  admin: Admin,
  entrada: PedidoDeSaida,
): Promise<void> {
  try {
    const { data, error } = await admin
      .from("demandas")
      .select("id, revision")
      .eq("organization_id", entrada.organizationId)
      .eq("contact_id", entrada.contactId)
      .is("fechada_em", null);
    if (error) {
      logger.warn("pos-entrada: demandas do contato que pediu para parar não lidas", {
        organization_id: entrada.organizationId,
        contact_id: entrada.contactId,
        detail: error.message.slice(0, 160),
      });
      return;
    }
    for (const demanda of (data ?? []) as Array<{ id: string; revision: number }>) {
      try {
        const { error: encerraErro } = await admin.rpc("fn_demanda_encerrar", {
          p_org: entrada.organizationId,
          p_demanda: demanda.id,
          p_expected: demanda.revision,
          p_desfecho: DESFECHO_DA_DEMANDA_POR_OPT_OUT,
          // `null` = não foi uma pessoa: `encerrada_por` referencia `auth.users`;
          // o ator de sistema fica no audit abaixo.
          p_actor: null as unknown as string,
        });
        if (encerraErro) {
          logger.warn("pos-entrada: demanda de quem pediu para parar não encerrada", {
            organization_id: entrada.organizationId,
            contact_id: entrada.contactId,
            demanda_id: demanda.id,
            detail: encerraErro.message.slice(0, 160),
          });
          continue;
        }
        await audit({
          action: "demanda.encerrada",
          organizationId: entrada.organizationId,
          resourceType: "demanda",
          resourceId: demanda.id,
          requestId: entrada.requestId ?? `opt-out:${entrada.conversationId}`,
          metadata: {
            desfecho: DESFECHO_DA_DEMANDA_POR_OPT_OUT,
            contact_id: entrada.contactId,
            actor_type: ATOR_DO_OPT_OUT.type,
            actor_id: ATOR_DO_OPT_OUT.id,
          },
        });
      } catch (err) {
        logger.warn("pos-entrada: demanda de quem pediu para parar não encerrada", {
          organization_id: entrada.organizationId,
          contact_id: entrada.contactId,
          demanda_id: demanda.id,
          detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
        });
      }
    }
  } catch (err) {
    logger.warn("pos-entrada: encerramento das demandas de quem pediu para parar falhou", {
      organization_id: entrada.organizationId,
      contact_id: entrada.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
  }
}

/** 2 · A conversa vira demanda no funil. */
async function abrirDemanda(
  admin: Admin,
  entrada: EntradaDeMensagem,
  atribuicaoDaMensagem?: AtribuicaoDeAnuncio | void,
): Promise<void> {
  // Sem ID retornado pelo INSERT, ainda tentamos abrir a demanda pelo caminho
  // legado. A prova CTWA exige um ID persistido e não nasce desta alternativa.
  try {
    const nascimento = await garantirLeadDaConversa(admin, {
      organizationId: entrada.organizationId,
      contactId: entrada.contactId,
      conversationId: entrada.conversationId,
      messageId: entrada.messageId,
      nomeDoContato: entrada.nomeDoContato,
      origem: origemDoNegocioPeloCanal(entrada.canal),
      ...(atribuicaoDaMensagem ? { atribuicaoDaMensagem } : {}),
    });

    // Os DOIS desfechos viram log. Sem a linha do "não criou", o silêncio de
    // "já existia" e o de "a organização não tem funil configurado" têm a mesma …
    logger.info(nascimento.criado ? "pos-entrada: lead criado" : "pos-entrada: lead nao criado", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      origem: entrada.origem,
      ...(nascimento.criado ? { lead_id: nascimento.leadId } : { motivo: nascimento.motivo }),
    });
  } catch (err) {
    logger.error("pos-entrada: nascimento do lead falhou (a mensagem entra assim mesmo)", {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      origem: entrada.origem,
      error: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }
}

/** 3 · Acorda o agente. */
async function pedirDespachoDoAgente(admin: Admin, entrada: EntradaDeMensagem): Promise<void> {
  if (!entrada.messageId) return;

  // Canal desativado pelo operador nunca acorda o agente: a entrega foi gravada
  // (quarentena), mas não gera turno, fila nem gasto.
  try {
    const idsOff = await idsDosCanaisDesativados(admin, entrada.organizationId);
    if (idsOff.includes(entrada.channelSessionId)) {
      logger.info("pos-entrada: canal desativado — despacho pulado", {
        organization_id: entrada.organizationId,
        conversation_id: entrada.conversationId,
        origem: entrada.origem,
      });
      return;
    }
  } catch (err) {
    logger.warn("pos-entrada: leitura de canais desativados falhou — despachando", {
      organization_id: entrada.organizationId,
      detail: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }

  const { error } = await admin.rpc("emit_event" as never, {
    p_event_type: "ai_agent.dispatch_requested",
    p_entity_kind: "message",
    p_entity_id: entrada.messageId,
    p_payload: {
      organization_id: entrada.organizationId,
      conversation_id: entrada.conversationId,
      contact_id: entrada.contactId,
      channel_session_id: entrada.channelSessionId,
      inbound_message_id: entrada.messageId,
    },
    p_metadata: { source: entrada.origem, request_id: entrada.requestId },
    p_organization_id: entrada.organizationId,
  } as never);

  if (error) {
    logger.warn("pos-entrada: emit ai_agent.dispatch_requested falhou", {
      organization_id: entrada.organizationId,
      message_id: entrada.messageId,
      origem: entrada.origem,
      detail: error.message.slice(0, 160),
    });
  }
}

/** 4 · A origem de site/landing page veio junto com o texto? (#924) */
async function guardarOrigemDaPagina(
  admin: Admin,
  entrada: EntradaDeMensagem,
): Promise<AtribuicaoDeAnuncio | void> {
  // O Google também usa [ref:] e precisa atravessar TODOS os canais antes do
  // nascimento do card. Preserva a regra já existente:
  if ((!entrada.canal || entrada.canal === "whatsapp") && PADRAO_DO_REF.test(entrada.texto ?? "")) {
    try {
      const atribuicao = await extrairEEstamparAtribuicaoGoogle(
        admin, entrada.organizationId, entrada.contactId, entrada.texto,
      );
      if (atribuicao) return atribuicao;
    } catch (erro) {
      logger.error("pos-entrada: atribuição do clique falhou (a mensagem entra assim mesmo)", {
        contactId: entrada.contactId,
        error: erro instanceof Error ? erro.message.slice(0, 160) : "desconhecido",
      });
    }
  }
  const achada = extrairOrigemDaPagina(entrada.texto);
  // O ref não é lido no banco aqui: a leitura CONSOME o clique, e consumir um
  // clique fora da primeira mensagem o queimaria sem estampar ninguém.
  const ref = achada ? null : (PADRAO_DO_REF.exec(entrada.texto ?? "")?.[1] ?? null);
  // O caso comum: quase nenhuma mensagem traz código de página nem ref.
  if (!achada && !ref) {
    await casarOrigemPorHorario(admin, entrada);
    return;
  }

  try {
    // A consulta vem ANTES de qualquer escrita, e DENTRO do try: falha de
    // leitura não pode virar estampa.
    if (
      !(await ehAPrimeiraMensagemDoContato(
        admin,
        entrada.organizationId,
        entrada.contactId,
        entrada.messageId,
      ))
    ) {
      logger.info("pos-entrada: código de origem fora da primeira mensagem (ignorado)", {
        contactId: entrada.contactId,
        messageId: entrada.messageId,
      });
      return;
    }

    const utm = achada
      ? achada.utm
      : ref
        ? (await casarClickRef(admin, entrada.organizationId, ref, entrada.contactId))?.utm
        : undefined;
    if (!utm) {
      // Ref que não casa é sinal NOSSO que não fechou: já consumido, de outra
      // organização, ou de um clique que nunca foi gravado.
      logger.warn("pos-entrada: ref da página não casou (a mensagem entra assim mesmo)", {
        contactId: entrada.contactId,
      });
      return;
    }

    const origem = { utm, capturadaEm: new Date().toISOString() };

    const gravou = await estamparOrigemDaPagina(admin, entrada.organizationId, entrada.contactId, origem);
    if (!gravou) {
      logger.warn("pos-entrada: origem da página NÃO gravada (a mensagem entra assim mesmo)", {
        contactId: entrada.contactId,
        utm_source: origem.utm.utm_source ?? null,
      });
      return;
    }
    logger.info("pos-entrada: origem da página gravada", {
      contactId: entrada.contactId,
      utm: Object.keys(origem.utm),
    });
  } catch (erro) {
    logger.error("pos-entrada: origem da página falhou (a mensagem entra assim mesmo)", {
      contactId: entrada.contactId,
      error: erro instanceof Error ? erro.message.slice(0, 160) : String(erro).slice(0, 160),
    });
  }
}
