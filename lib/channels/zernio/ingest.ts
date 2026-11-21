import type { SocialMessage } from "../social/parser";
import { ehCanalDeConversa } from "@/lib/channels/canais-de-conversa";
/** Ingestão do canal intermediado: webhook → contato, conversa, mensagem. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { audit } from "@/lib/audit";
import { corpoDaLocalizacao } from "@/lib/messaging/localizacao";
import { encontrarContatoPorTelefone } from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { marcarConversaComMensagem } from "@/lib/channels/marcar-conversa";
import { emitirTelefoneGanho } from "@/lib/contacts/telefone-ganho";

import { extrairAtribuicaoMeta } from "@/lib/channels/atribuicao-de-anuncio-oficial";
import { estamparAtribuicaoDoContato, metadataDoAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { ancoraCtwaDaMensagem } from "@/lib/leads/prova-meta-lead-submitted";
import {
  pausarIaPorAtendimentoManual,
  type FalhaDaPausa,
  type MotivoDaPausaNaoGravada,
} from "@/lib/escalacao/atendimento-manual";
import {
  ecoDaTransmissao,
  ligarEcoAoDestinatario,
  metadataDoEco,
  type EcoDaTransmissao,
} from "@/lib/campanhas/transmissao";
import { consumirRespostaDoSuporteNoWhatsApp } from "@/lib/escalacao/resposta-whatsapp-ao-caso";

import { aplicarEfeitosPosEntrada } from "../pos-entrada";

import { completarLocalizacao, pedirNovaBuscaDoPino, pinoFicouSemCoordenadas } from "./localizacao";
import { parseZernioInbound, type ZernioIdentity, type ZernioInboundMessage } from "./webhook";

export interface ZernioIngestResult {
  status: "ingested" | "duplicate" | "ignored" | "unknown_account";
  conversationId?: string;
  messageId?: string;
  /** Por que foi ignorado — vai para o log, e é o que se lê quando "sumiu". */
  reason?: string;
  /** A mensagem ENTROU, mas a pausa da IA não foi garantida (#534). */
  pausaDaIANaoGravada?: MotivoDaPausaNaoGravada;
}

/** Aviso durável de que a pausa da IA não foi garantida (#534). */
function avisarPausaNaoGravada(falha: FalhaDaPausa): Promise<void> {
  return audit({
    action: "ai.pausa_nao_gravada",
    organizationId: falha.organizationId,
    resourceType: "conversation",
    resourceId: falha.conversationId,
    metadata: {
      canal: falha.canal ?? "zernio",
      motivo: falha.motivo,
      detalhe: falha.detalhe ?? null,
    },
  });
}

/**
 * Identidade → `wa_identity`, o mesmo vocabulário que o canal por QR já usa
 * (`phone:+E164` | `lid:<digits>`).
 */
export function waIdentityFrom(identity: ZernioIdentity): string | null {
  if (!identity.anchor) return null;
  return identity.anchor.kind === "phone"
    ? `phone:${identity.anchor.value}`
    : `lid:${identity.anchor.value}`;
}

/** Grava um evento já lido e autenticado. */
export async function ingestZernioInbound(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    channelSessionId: string;
    payload: unknown;
    socialMessage?: SocialMessage;
    /**
     * Quem chama é o reprocessamento de uma entrada aceita: a linha do arquivo
     * não terminou, então um `duplicate` pode ser ingestão interrompida depois …
     */
    retomada?: boolean;
  },
): Promise<ZernioIngestResult> {
  const lida = input.socialMessage ?? parseZernioInbound(input.payload);
  if (!lida) return { status: "ignored", reason: "evento_sem_interesse" };
  // O pino do WhatsApp traz as coordenadas no próprio evento (`metadata.location`);
  // aqui ele só ganha o endereço aproximado.
  const msg = input.socialMessage ? lida : await completarLocalizacao(admin, input.organizationId, lida);

  // Evento de DESFECHO: a mensagem já existe (ou nem é nossa). Só atualiza o
  // status — inserir aqui criaria uma segunda linha para a mesma mensagem, uma …
  if (msg.kind === "status") {
    const { data } = await admin
      .from("messages")
      .update({
        status: msg.status,
        ...(msg.errorReason ? { error_message: msg.errorReason, error_code: "zernio_error" } : {}),
      })
      .eq("organization_id", input.organizationId)
      .eq("channel_session_id", input.channelSessionId)
      .eq("external_id", msg.externalId)
      // Não rebaixa: `read` chegando depois de `delivered` é progresso, mas um
      // `delivered` atrasado depois de `read` voltaria o tique para trás. A
      // ordem de entrega do webhook não é garantida.
      .not("status", "in", "(read)")
      .select("id");
    const afetadas = (data ?? []).length;
    await carimbarHoraDoDesfecho(admin, input, msg);
    return afetadas > 0
      ? { status: "ingested", reason: `status_${msg.status}` }
      : { status: "ignored", reason: "mensagem_desconhecida" };
  }

  // Antes da resolução pela thread E do upsert do contato — os DOIS caminhos
  // criam conversa, e é o nascimento dela que dispara o pedido de rodízio pelo …
  if (
    await consumirRespostaDoSuporteNoWhatsApp(admin, {
      organizationId: input.organizationId,
      channelSessionId: input.channelSessionId,
      identidade: {
        kind: msg.identity.phone ? "phone" : "unknown",
        phone: msg.identity.phone,
        lid: null,
      },
      direction: msg.direction,
      texto: msg.text,
      externalId: msg.externalId,
    })
  ) {
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  // O provider dá um id próprio à conversa. Se já existe uma com esse id, é a
  // MESMA pessoa — ele acabou de dizer isso.
  const existente = await conversaPelaThread(
    admin,
    input.organizationId,
    msg.conversationId,
    input.channelSessionId,
  );
  if (existente) {
    /** Preenchido quando a pausa da IA falhou — sobe no resultado (#534). */
    let pausaDaIANaoGravada: MotivoDaPausaNaoGravada | undefined;
    if (input.socialMessage) {
      // A plataforma vai CRUA para uma coluna com CHECK. Num clone cujo banco
      // ainda não conhece esta rede, o INSERT volta 23514 — e como o provedor …
      if (!ehCanalDeConversa(input.socialMessage.platform)) {
        logger.error("zernio: rede sem canal correspondente no banco — conversa não atualizada", {
          organization_id: input.organizationId,
          platform: input.socialMessage.platform,
          detalhe: "falta o valor no CHECK de conversations.channel (migration)",
        });
        return { status: "ignored", reason: "canal_desconhecido" };
      }
      const { error } = await admin
        .from("conversations")
        .update({ channel: input.socialMessage.platform })
        .eq("organization_id", input.organizationId)
        .eq("id", existente.id);
      if (error) throw new Error("social_conversation_update_failed");
    }
    const ecoNaExistente = await ecoDeTransmissao(admin, input.organizationId, msg, existente.contact_id);
    const inseridaNaExistente = await insertMessage(admin, {
      organizationId: input.organizationId,
      conversationId: existente.id,
      contactId: existente.contact_id,
      channelSessionId: input.channelSessionId,
      msg,
      eco: ecoNaExistente,
    });
    // O telefone pode chegar agora e faltar no contato — vale gravar.
    if (msg.identity.phone) {
      const telefone = canonicalPhoneBR(msg.identity.phone);
      const { data: afetadas } = await admin
        .from("contacts")
        .update({ phone_number: telefone })
        .eq("id", existente.contact_id)
        .is("phone_number", null)
        .select("id");
      if (((afetadas as { id: string }[] | null) ?? []).length > 0) {
        await emitirTelefoneGanho(admin, {
          organizationId: input.organizationId,
          contactId: existente.contact_id,
          telefone,
          origem: "zernio.ingest.thread_existente",
        });
      }
    }
    if (inseridaNaExistente !== "duplicate") {
      await marcarConversa(admin, input.organizationId, existente.id, msg);
      if (msg.attachments[0]?.url) {
        await pedirPersistenciaDaMidia(
          admin,
          input.organizationId,
          existente.id,
          inseridaNaExistente,
        );
      }
      if (!input.socialMessage && pinoFicouSemCoordenadas(msg)) {
        await pedirNovaBuscaDoPino(admin, input.organizationId, inseridaNaExistente, msg);
      }
      await efeitosDaEntrada(
        admin,
        input,
        msg,
        existente.contact_id,
        existente.id,
        inseridaNaExistente,
      );
      if (ecoNaExistente) {
        await ligarEcoAoDestinatario(admin, ecoNaExistente, {
          id: inseridaNaExistente,
          conversationId: existente.id,
          enviadaEm: msg.sentAt,
        });
      }
      if (input.socialMessage && msg.direction === "outbound" && !ehDeTransmissao(msg)) {
        // #534: sem `avisar`, a falha da pausa viraria um `false` que ninguém lê.
        await pausarIaPorAtendimentoManual(admin, {
          organizationId: input.organizationId,
          conversationId: existente.id,
          canal: "zernio",
          avisar: (falha) => {
            pausaDaIANaoGravada = falha.motivo;
            return avisarPausaNaoGravada(falha);
          },
        });
      }
    }
    if (inseridaNaExistente === "duplicate") {
      return desfechoDaDuplicata(admin, input, msg, existente.id);
    }
    return {
      status: "ingested",
      conversationId: existente.id,
      messageId: inseridaNaExistente,
      ...(pausaDaIANaoGravada ? { pausaDaIANaoGravada } : {}),
    };
  }

  const identity = input.socialMessage
    ? `${input.socialMessage.platform}:${msg.accountId}:${input.socialMessage.participantId}`
    : waIdentityFrom(msg.identity);
  if (!identity) {
    // Evento sem âncora utilizável. Recusar é o certo: criar contato anônimo
    // faria a próxima mensagem da MESMA pessoa virar um segundo contato.
    return { status: "ignored", reason: "sem_identidade_utilizavel" };
  }

  const contactId = input.socialMessage
    ? await upsertSocialContact(admin, input.organizationId, identity, msg.identity.displayName)
    : await upsertContact(admin, input.organizationId, msg, identity);
  if (!contactId) return { status: "ignored", reason: "contato_nao_resolvido" };

  const conversationId = await upsertConversation(admin, {
    organizationId: input.organizationId,
    contactId,
    channelSessionId: input.channelSessionId,
    providerConversationId: msg.conversationId,
  });
  if (!conversationId) return { status: "ignored", reason: "conversa_nao_resolvida" };
  if (input.socialMessage) {
    // Mesma guarda do ramo acima: sem ela, rede nova = 23514 reentregue para
    // sempre. Ver `lib/channels/canais-de-conversa.ts`.
    if (!ehCanalDeConversa(input.socialMessage.platform)) {
      logger.error("zernio: rede sem canal correspondente no banco — conversa não atualizada", {
        organization_id: input.organizationId,
        platform: input.socialMessage.platform,
        detalhe: "falta o valor no CHECK de conversations.channel (migration)",
      });
      return { status: "ignored", reason: "canal_desconhecido" };
    }
    const { error } = await admin
      .from("conversations")
      .update({ channel: input.socialMessage.platform })
      .eq("organization_id", input.organizationId)
      .eq("id", conversationId);
    if (error) throw new Error("social_conversation_update_failed");
  }

  const eco = await ecoDeTransmissao(admin, input.organizationId, msg, contactId);
  const inserted = await insertMessage(admin, {
    organizationId: input.organizationId,
    conversationId,
    contactId,
    channelSessionId: input.channelSessionId,
    msg,
    eco,
  });

  if (inserted === "duplicate") return desfechoDaDuplicata(admin, input, msg, conversationId);

  await marcarConversa(admin, input.organizationId, conversationId, msg);
  if (msg.attachments[0]?.url) {
    await pedirPersistenciaDaMidia(admin, input.organizationId, conversationId, inserted);
  }
  if (!input.socialMessage && pinoFicouSemCoordenadas(msg)) {
    await pedirNovaBuscaDoPino(admin, input.organizationId, inserted, msg);
  }
  await efeitosDaEntrada(admin, input, msg, contactId, conversationId, inserted);
  if (eco) {
    await ligarEcoAoDestinatario(admin, eco, { id: inserted, conversationId, enviadaEm: msg.sentAt });
  }

  // SAÍDA feita por fora do CRM = uma pessoa respondeu o cliente à mão (celular,
  // outra plataforma na mesma conta). A IA para nesta conversa.
  let pausaDaIANaoGravada: MotivoDaPausaNaoGravada | undefined;
  if (msg.direction === "outbound" && !ehDeTransmissao(msg)) {
    // #534: sem `avisar`, a falha da pausa viraria um `false` que ninguém lê.
    await pausarIaPorAtendimentoManual(admin, {
      organizationId: input.organizationId,
      conversationId,
      canal: "zernio",
      avisar: (falha) => {
        pausaDaIANaoGravada = falha.motivo;
        return avisarPausaNaoGravada(falha);
      },
    });
  }

  return {
    status: "ingested",
    conversationId,
    messageId: inserted,
    ...(pausaDaIANaoGravada ? { pausaDaIANaoGravada } : {}),
  };
}

async function desfechoDaDuplicata(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; retomada?: boolean },
  msg: ZernioInboundMessage,
  conversationId: string,
): Promise<ZernioIngestResult> {
  const retomou = input.retomada && (await retomarEfeitosDaEntrada(admin, input, msg));
  return retomou
    ? { status: "duplicate", conversationId, reason: "efeitos_retomados" }
    : { status: "duplicate", conversationId };
}

/**
 * A mensagem gravada cuja ingestão parou no meio: o processo morreu depois do
 * INSERT, e o `23505` da repetição não diz se os efeitos rodaram.
 */
async function retomarEfeitosDaEntrada(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string },
  msg: ZernioInboundMessage,
): Promise<boolean> {
  const { data, error } = await admin
    .from("messages")
    .select("id, conversation_id, contact_id, direction, sent_at")
    .eq("organization_id", input.organizationId)
    .eq("external_id", msg.externalId)
    .maybeSingle();
  if (error) throw new Error(`zernio_retomada_failed: ${error.message}`);
  const gravada = data as {
    id: string;
    conversation_id: string;
    contact_id: string;
    direction: string;
    sent_at: string;
  } | null;
  if (gravada?.direction !== "inbound") return false;

  if (await despachoJaPedido(admin, input.organizationId, gravada.id)) return false;

  const { data: conversa, error: erroDaConversa } = await admin
    .from("conversations")
    .select("last_inbound_at")
    .eq("organization_id", input.organizationId)
    .eq("id", gravada.conversation_id)
    .maybeSingle();
  if (erroDaConversa) throw new Error(`zernio_retomada_failed: ${erroDaConversa.message}`);
  const carimbo = (conversa as { last_inbound_at: string | null } | null)?.last_inbound_at ?? null;
  if (carimbo === null || Date.parse(carimbo) < Date.parse(gravada.sent_at)) {
    await marcarConversa(admin, input.organizationId, gravada.conversation_id, { ...msg, sentAt: gravada.sent_at });
  }

  if (msg.attachments[0]?.url) {
    await pedirPersistenciaDaMidia(admin, input.organizationId, gravada.conversation_id, gravada.id);
  }
  if (pinoFicouSemCoordenadas(msg)) {
    await pedirNovaBuscaDoPino(admin, input.organizationId, gravada.id, msg);
  }
  await efeitosDaEntrada(admin, input, msg, gravada.contact_id, gravada.conversation_id, gravada.id);
  return true;
}

/**
 * O marco de `retomarEfeitosDaEntrada`: esta mensagem já pediu o despacho do
 * agente? O reprocessamento usa a mesma régua na linha que passou da janela. …
 */
export async function despachoJaPedido(
  admin: SupabaseClient,
  organizationId: string,
  messageId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("event_log")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("entity_kind", "message")
    .eq("entity_id", messageId)
    .eq("event_type", "ai_agent.dispatch_requested")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`zernio_retomada_failed: ${error.message}`);
  return data !== null;
}

/**
 * O contato já cadastrado desta mensagem, sem criar nada: pela thread, depois
 * pelo telefone. `null` = ninguém no CRM para esta pessoa.
 */
export async function contatoConhecidoDaEntrada(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string | null,
  msg: ZernioInboundMessage,
): Promise<{ contactId: string; conversationId: string | null } | null> {
  const conversa = channelSessionId
    ? await conversaPelaThread(admin, organizationId, msg.conversationId, channelSessionId)
    : null;
  if (conversa) return { contactId: conversa.contact_id, conversationId: conversa.id };
  const contato = msg.identity.phone
    ? await encontrarContatoPorTelefone(admin, organizationId, msg.identity.phone)
    : null;
  return contato ? { contactId: contato.id, conversationId: null } : null;
}

/** Os efeitos de negócio da mensagem que acabou de entrar. */
async function efeitosDaEntrada(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    channelSessionId: string;
    requestId?: string;
    socialMessage?: Pick<SocialMessage, "platform">;
  },
  msg: ZernioInboundMessage,
  contactId: string,
  conversationId: string,
  messageId: string,
): Promise<void> {
  if (msg.direction !== "inbound") return;

  // O `referral` do webhook oficial é o caminho CONFIÁVEL de atribuição —
  // documentado pela plataforma, ao contrário do best-effort do WAHA.
  const atribuicao = extrairAtribuicaoMeta(msg.referral);
  if (atribuicao) await estamparAtribuicaoDoContato(admin, input.organizationId, contactId, atribuicao);

  await aplicarEfeitosPosEntrada(admin, {
    organizationId: input.organizationId,
    contactId,
    conversationId,
    messageId,
    channelSessionId: input.channelSessionId,
    texto: msg.text,
    nomeDoContato: msg.identity.displayName,
    requestId: input.requestId,
    origem: "zernio_webhook",
    // A rede é o canal que os dois ramos acima já gravaram em
    // `conversations.channel`; sem ela o negócio nasce como WhatsApp.
    canal: input.socialMessage?.platform,
  });
}

/** Carimba a conversa com o que acabou de chegar. */
async function marcarConversa(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  msg: ZernioInboundMessage,
): Promise<void> {
  await marcarConversaComMensagem(admin, {
    organizationId,
    conversationId,
    direction: msg.direction,
    preview: (msg.text ?? "").slice(0, 200),
    // `sentAt` do provider quando existe: a ordem da lista e o cálculo da janela
    // têm que usar a hora em que o cliente ESCREVEU, não a hora em que o webhook …
    at: msg.sentAt ?? new Date().toISOString(),
    canal: "zernio",
  });

}

/** Pede a persistência dos bytes do anexo. */
async function pedirPersistenciaDaMidia(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  messageId: string,
): Promise<void> {
  const { error } = await admin.rpc(
    "emit_event" as never,
    {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: messageId,
      p_payload: { message_id: messageId, conversation_id: conversationId },
      p_metadata: { source: "zernio_webhook" },
      p_organization_id: organizationId,
    } as never,
  );
  if (error) {
    logger.warn("[zernio] emit media.persist_requested falhou", {
      messageId,
      detail: error.message,
    });
  }
}

/** A conversa que o provider já associou a esta thread, se houver. */
async function conversaPelaThread(
  admin: SupabaseClient,
  organizationId: string,
  providerConversationId: string,
  channelSessionId: string,
): Promise<{ id: string; contact_id: string } | null> {
  const { data, error } = await admin
    .from("conversations")
    .select("id, contact_id")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .eq("provider_conversation_id", providerConversationId)
    .maybeSingle();
  // PGRST116 = mais de uma conversa nesta thread (o índice não é único): não é
  // falha de banco, e a resolução pela âncora segue valendo.
  if (error && error.code !== "PGRST116") throw new Error(`zernio_thread_lookup_failed: ${error.message}`);
  const row = data as { id: string; contact_id: string | null } | null;
  return row?.contact_id ? { id: row.id, contact_id: row.contact_id } : null;
}

async function upsertContact(
  admin: SupabaseClient,
  organizationId: string,
  msg: ZernioInboundMessage,
  identity: string,
): Promise<string | null> {
  const kind = identity.startsWith("phone:") ? "phone" : "lid";
  const valor = identity.slice(identity.indexOf(":") + 1);
  const phoneBruto = kind === "phone" ? valor : msg.identity.phone;
  const existente = phoneBruto
    ? await encontrarContatoPorTelefone(admin, organizationId, phoneBruto)
    : null;
  const phone = existente?.phone_number
    ? canonicalPhoneBR(existente.phone_number)
    : phoneBruto
      ? canonicalPhoneBR(phoneBruto)
      : null;

  // Reusa a RPC do canal por QR: ela já resolve a corrida de dois webhooks
  // simultâneos numa transação, e escrever um segundo upsert seria criar um …
  const { data, error } = await admin.rpc("fn_upsert_wa_contact", {
    p_org: organizationId,
    p_kind: kind,
    p_phone: phone,
    p_lid: kind === "lid" ? valor : null,
    p_chat_id: msg.conversationId,
    p_notify: msg.identity.displayName ?? msg.identity.username ?? null,
  });
  // Erro de banco LANÇA, como em `insertMessage`: devolver `null` faria a ingestão
  // responder `ignored` e a mensagem aceita fechar como processada sem ter entrado.
  if (error) throw new Error(`zernio_contact_upsert_failed: ${error.message}`);
  const contactId = (data as string) ?? null;
  if (!contactId) return null;

  // O telefone entra MESMO quando a âncora é o id opaco.
  if (msg.identity.phone && !existente?.achado_pelo_extra) {
    const telefone = canonicalPhoneBR(msg.identity.phone);
    const { data: afetadas } = await admin
      .from("contacts")
      .update({ phone_number: telefone })
      .eq("id", contactId)
      .is("phone_number", null)
      .select("id");
    if (((afetadas as { id: string }[] | null) ?? []).length > 0) {
      await emitirTelefoneGanho(admin, {
        organizationId,
        contactId,
        telefone,
        origem: "zernio.ingest.upsert_contato",
      });
    }
  }

  return contactId;
}

async function upsertConversation(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    contactId: string;
    channelSessionId: string;
    providerConversationId: string;
  },
): Promise<string | null> {
  const { data, error } = await admin.rpc("fn_upsert_wa_conversation", {
    p_org: input.organizationId,
    p_contact: input.contactId,
    p_session: input.channelSessionId,
  });
  if (error) throw new Error(`zernio_conversation_upsert_failed: ${error.message}`);
  if (!data) return null;
  const conversationId = data as string;

  // A thread do provider, que é o motivo deste módulo existir.
  await admin
    .from("conversations")
    .update({ provider_conversation_id: input.providerConversationId })
    .eq("id", conversationId);

  return conversationId;
}

async function insertMessage(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    channelSessionId: string;
    msg: ZernioInboundMessage;
    /** O eco de uma transmissão de campanha: a linha nasce como a da campanha. */
    eco?: EcoDaTransmissao | null;
  },
): Promise<string | "duplicate"> {
  const { msg, eco } = input;
  const temAnexo = msg.attachments.length > 0;
  const primeiro = msg.attachments[0];
  // O anúncio DESTA mensagem, quando ela nasceu de um clique. O contato guarda
  // só o primeiro (primeiro toque, em `efeitosDaEntrada`);
  const anuncio =
    msg.direction === "inbound" ? metadataDoAnuncio(extrairAtribuicaoMeta(msg.referral)) : {};

  const { data, error } = await admin
    .from("messages")
    .insert({
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      contact_id: input.contactId,
      channel_session_id: input.channelSessionId,
      external_id: msg.externalId,
      // A primeira versão descartava tudo que era `outgoing`, para não duplicar
      // os envios do próprio CRM. O efeito colateral custou caro:
      direction: msg.direction,
      // O default da coluna é `'crm'`, e ele mente aqui: quem passou por este
      // arquivo chegou pelo webhook do provider, não pelo composer.
      sent_via: eco ? "automation" : "external_device",
      status: msg.direction === "outbound" ? (msg.status ?? "sent") : "delivered",
      type: eco ? "template" : temAnexo ? tipoDoAnexo(primeiro?.type) : msg.location ? "location" : "text",
      // O pino vira link do mapa no corpo: é o que o agente lê e o que a
      // prévia da conversa mostra. As coordenadas ficam no metadata para a tela.
      body: eco?.corpo ?? (msg.location ? corpoDaLocalizacao(msg.location) : msg.text),
      ...(eco ? { template_name: eco.modelo, template_language: eco.idioma } : {}),
      // A URL do anexo NÃO é pública: é endpoint autenticado do provider, e a
      // plataforma descarta a mídia depois de um tempo.
      ...(temAnexo && primeiro?.url
        ? { media_url: primeiro.url, media_mime: mimeDoAnexo(primeiro.type) }
        : {}),
      metadata: {
        ...(temAnexo
          ? { provider_attachments: msg.attachments }
          : msg.location
            ? { location: msg.location }
            : {}),
        ...anuncio,
        ...(eco ? metadataDoEco(eco) : {}),
        ...(msg.direction === "inbound" ? ancoraCtwaDaMensagem(extrairAtribuicaoMeta(msg.referral)) : {}),
      },
      ...(msg.sentAt ? { sent_at: msg.sentAt } : {}),
    })
    .select("id")
    .maybeSingle();

  // 23505 = unique violation em (organization_id, external_id). É o desfecho
  // ESPERADO de uma reentrega, não um erro:
  if (error?.code === "23505") return "duplicate";
  if (error || !data) throw new Error(`zernio_ingest_insert_failed: ${error?.message ?? "no id"}`);

  return (data as { id: string }).id;
}

/** A saída veio de uma transmissão do provedor — de campanha ou do painel dele. */
function ehDeTransmissao(msg: ZernioInboundMessage): boolean {
  return msg.direction === "outbound" && (msg.sentVia === "broadcast" || !!msg.broadcastId);
}

/** A campanha e o destinatário do eco, quando ele é de uma transmissão de campanha. */
async function ecoDeTransmissao(
  admin: SupabaseClient,
  organizationId: string,
  msg: ZernioInboundMessage,
  contactId: string,
): Promise<EcoDaTransmissao | null> {
  if (msg.direction !== "outbound" || msg.kind !== "message" || !msg.broadcastId) return null;
  return ecoDaTransmissao(admin, {
    organizationId,
    transmissaoId: msg.broadcastId,
    contactId,
    telefone: msg.identity.phone,
  });
}

/** Dica de mime a partir do tipo declarado no webhook. */
function mimeDoAnexo(tipo: string | undefined): string | null {
  switch (tipo) {
    case "image":
      return "image/jpeg";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/ogg";
    default:
      return null;
  }
}

/** Tipo do anexo do provider → vocabulário de `messages.type`. */
function tipoDoAnexo(tipo: string | undefined): string {
  switch (tipo) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "sticker":
      return "sticker";
    default:
      return "document";
  }
}

/** Aplica a edição ou o apagamento numa mensagem que JÁ existe. */
export async function aplicarEdicaoZernio(
  admin: SupabaseClient,
  organizationId: string,
  edicao: { externalId: string; tipo: "edited" | "deleted"; body: string | null },
): Promise<"aplicado" | "sem_alvo"> {
  const agora = new Date().toISOString();
  const patch =
    edicao.tipo === "deleted"
      ? { revoked_at: agora }
      : // Edição sem corpo novo não zera o texto: seria trocar a versão velha
      // (útil) por um vazio (inútil), e o evento sem corpo é justamente o …
        edicao.body !== null
        ? { body: edicao.body, edited_at: agora }
        : { edited_at: agora };

  const { data } = await admin
    .from("messages")
    .update(patch)
    .eq("organization_id", organizationId)
    .eq("external_id", edicao.externalId)
    .select("id");

  return (data ?? []).length > 0 ? "aplicado" : "sem_alvo";
}

/** Concurrent first messages share a database uniqueness constraint. */
async function upsertSocialContact(
  admin: SupabaseClient,
  org: string,
  identity: string,
  name: string | null,
): Promise<string> {
  // Contato FUNDIDO não é alvo: ele aponta para o vencedor da fusão, e
  // escrever nele é escrever num cadastro que ninguém mais lê — o mesmo motivo …
  const { data: existing, error: readError } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", org)
    .eq("social_identity", identity)
    .is("is_merged_into", null)
    .maybeSingle();
  if (readError) throw new Error("social_contact_lookup_failed");
  if (existing) return existing.id as string;
  const { data, error } = await admin
    .from("contacts")
    .insert({
      organization_id: org,
      social_identity: identity,
      name,
      display_name: name,
      source: "social",
    })
    .select("id")
    .single();
  if (error?.code === "23505") {
    const { data: winner, error: retryError } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", org)
      .eq("social_identity", identity)
      // Mesma guarda da busca acima: quem perdeu a corrida procura o VIVO.
      // O `.single()` reclama de zero e de duas — sem o filtro, uma ficha
      // mesclada com a mesma identidade tornaria "duas" alcançável.
      .is("is_merged_into", null)
      .single();
    if (retryError || !winner) throw new Error("social_contact_race_failed");
    return winner.id as string;
  }
  if (error || !data) throw new Error("social_contact_create_failed");
  return data.id as string;
}

/** A HORA do desfecho — `delivered_at` e `read_at` — e não só o estado. */
async function carimbarHoraDoDesfecho(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string },
  msg: ZernioInboundMessage,
): Promise<void> {
  const colunas =
    msg.status === "read" ? (["delivered_at", "read_at"] as const)
    : msg.status === "delivered" ? (["delivered_at"] as const)
    : [];
  const quando = msg.statusAt ?? new Date().toISOString();
  for (const coluna of colunas) {
    const { error } = await admin
      .from("messages")
      .update({ [coluna]: quando })
      .eq("organization_id", input.organizationId)
      .eq("channel_session_id", input.channelSessionId)
      .eq("external_id", msg.externalId)
      .is(coluna, null);
    if (error) {
      logger.warn("[zernio] hora do desfecho não gravada", {
        organization_id: input.organizationId,
        coluna,
        erro: error.message,
      });
    }
  }
}

