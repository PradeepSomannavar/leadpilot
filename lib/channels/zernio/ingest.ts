import type { SocialMessage } from "../social/parser";
import { ehCanalDeConversa } from "@/lib/channels/canais-de-conversa";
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
  reason?: string;
  pausaDaIANaoGravada?: MotivoDaPausaNaoGravada;
}

function notifyPauseNotStored(failure: FalhaDaPausa): Promise<void> {
  return audit({
    action: "ai.pausa_nao_gravada",
    organizationId: failure.organizationId,
    resourceType: "conversation",
    resourceId: failure.conversationId,
    metadata: {
      canal: failure.canal ?? "zernio",
      motivo: failure.motivo,
      detalhe: failure.detalhe ?? null,
    },
  });
}

export function waIdentityFrom(identity: ZernioIdentity): string | null {
  if (!identity.anchor) return null;
  return identity.anchor.kind === "phone"
    ? `phone:${identity.anchor.value}`
    : `lid:${identity.anchor.value}`;
}

export async function ingestZernioInbound(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    channelSessionId: string;
    payload: unknown;
    socialMessage?: SocialMessage;
    retomada?: boolean;
  },
): Promise<ZernioIngestResult> {
  const read = input.socialMessage ?? parseZernioInbound(input.payload);
  if (!read) return { status: "ignored", reason: "evento_sem_interesse" };
  const msg = input.socialMessage ? read : await completarLocalizacao(admin, input.organizationId, read);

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
      .not("status", "in", "(read)")
      .select("id");
    const affected = (data ?? []).length;
    await timestampTimeOfOutcome(admin, input, msg);
    return affected > 0
      ? { status: "ingested", reason: `status_${msg.status}` }
      : { status: "ignored", reason: "mensagem_desconhecida" };
  }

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

  const existingLocal = await conversationByThread(
    admin,
    input.organizationId,
    msg.conversationId,
    input.channelSessionId,
  );
  if (existingLocal) {
    let pauseOfAiNotStored: MotivoDaPausaNaoGravada | undefined;
    if (input.socialMessage) {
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
        .eq("id", existingLocal.id);
      if (error) throw new Error("social_conversation_update_failed");
    }
    const echoInExisting = await echoOfBroadcast(admin, input.organizationId, msg, existingLocal.contact_id);
    const inseridaNaExistente = await insertMessage(admin, {
      organizationId: input.organizationId,
      conversationId: existingLocal.id,
      contactId: existingLocal.contact_id,
      channelSessionId: input.channelSessionId,
      msg,
      eco: echoInExisting,
    });
    if (msg.identity.phone) {
      const phoneLocal = canonicalPhoneBR(msg.identity.phone);
      const { data: affectedLocal } = await admin
        .from("contacts")
        .update({ phone_number: phoneLocal })
        .eq("id", existingLocal.contact_id)
        .is("phone_number", null)
        .select("id");
      if (((affectedLocal as { id: string }[] | null) ?? []).length > 0) {
        await emitirTelefoneGanho(admin, {
          organizationId: input.organizationId,
          contactId: existingLocal.contact_id,
          telefone: phoneLocal,
          origem: "zernio.ingest.thread_existente",
        });
      }
    }
    if (inseridaNaExistente !== "duplicate") {
      await markConversation(admin, input.organizationId, existingLocal.id, msg);
      if (msg.attachments[0]?.url) {
        await pedirPersistenciaDaMidia(
          admin,
          input.organizationId,
          existingLocal.id,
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
        existingLocal.contact_id,
        existingLocal.id,
        inseridaNaExistente,
      );
      if (echoInExisting) {
        await ligarEcoAoDestinatario(admin, echoInExisting, {
          id: inseridaNaExistente,
          conversationId: existingLocal.id,
          enviadaEm: msg.sentAt,
        });
      }
      if (input.socialMessage && msg.direction === "outbound" && !isOfBroadcast(msg)) {
        await pausarIaPorAtendimentoManual(admin, {
          organizationId: input.organizationId,
          conversationId: existingLocal.id,
          canal: "zernio",
          avisar: (failureLocal) => {
            pauseOfAiNotStored = failureLocal.motivo;
            return notifyPauseNotStored(failureLocal);
          },
        });
      }
    }
    if (inseridaNaExistente === "duplicate") {
      return outcomeOfDuplicate(admin, input, msg, existingLocal.id);
    }
    return {
      status: "ingested",
      conversationId: existingLocal.id,
      messageId: inseridaNaExistente,
      ...(pauseOfAiNotStored ? { pausaDaIANaoGravada: pauseOfAiNotStored } : {}),
    };
  }

  const identity = input.socialMessage
    ? `${input.socialMessage.platform}:${msg.accountId}:${input.socialMessage.participantId}`
    : waIdentityFrom(msg.identity);
  if (!identity) {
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

  const echo = await echoOfBroadcast(admin, input.organizationId, msg, contactId);
  const inserted = await insertMessage(admin, {
    organizationId: input.organizationId,
    conversationId,
    contactId,
    channelSessionId: input.channelSessionId,
    msg,
    eco: echo,
  });

  if (inserted === "duplicate") return outcomeOfDuplicate(admin, input, msg, conversationId);

  await markConversation(admin, input.organizationId, conversationId, msg);
  if (msg.attachments[0]?.url) {
    await pedirPersistenciaDaMidia(admin, input.organizationId, conversationId, inserted);
  }
  if (!input.socialMessage && pinoFicouSemCoordenadas(msg)) {
    await pedirNovaBuscaDoPino(admin, input.organizationId, inserted, msg);
  }
  await efeitosDaEntrada(admin, input, msg, contactId, conversationId, inserted);
  if (echo) {
    await ligarEcoAoDestinatario(admin, echo, { id: inserted, conversationId, enviadaEm: msg.sentAt });
  }

  let pauseOfAiNotStoredLocal: MotivoDaPausaNaoGravada | undefined;
  if (msg.direction === "outbound" && !isOfBroadcast(msg)) {
    await pausarIaPorAtendimentoManual(admin, {
      organizationId: input.organizationId,
      conversationId,
      canal: "zernio",
      avisar: (failureLocal2) => {
        pauseOfAiNotStoredLocal = failureLocal2.motivo;
        return notifyPauseNotStored(failureLocal2);
      },
    });
  }

  return {
    status: "ingested",
    conversationId,
    messageId: inserted,
    ...(pauseOfAiNotStoredLocal ? { pausaDaIANaoGravada: pauseOfAiNotStoredLocal } : {}),
  };
}

async function outcomeOfDuplicate(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; retomada?: boolean },
  msg: ZernioInboundMessage,
  conversationId: string,
): Promise<ZernioIngestResult> {
  const resumed = input.retomada && (await resumeEffectsOfEntry(admin, input, msg));
  return resumed
    ? { status: "duplicate", conversationId, reason: "efeitos_retomados" }
    : { status: "duplicate", conversationId };
}

async function resumeEffectsOfEntry(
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
  const stored = data as {
    id: string;
    conversation_id: string;
    contact_id: string;
    direction: string;
    sent_at: string;
  } | null;
  if (stored?.direction !== "inbound") return false;

  if (await despachoJaPedido(admin, input.organizationId, stored.id)) return false;

  const { data: conversation, error: errorOfConversation } = await admin
    .from("conversations")
    .select("last_inbound_at")
    .eq("organization_id", input.organizationId)
    .eq("id", stored.conversation_id)
    .maybeSingle();
  if (errorOfConversation) throw new Error(`zernio_retomada_failed: ${errorOfConversation.message}`);
  const timestamp = (conversation as { last_inbound_at: string | null } | null)?.last_inbound_at ?? null;
  if (timestamp === null || Date.parse(timestamp) < Date.parse(stored.sent_at)) {
    await markConversation(admin, input.organizationId, stored.conversation_id, { ...msg, sentAt: stored.sent_at });
  }

  if (msg.attachments[0]?.url) {
    await pedirPersistenciaDaMidia(admin, input.organizationId, stored.conversation_id, stored.id);
  }
  if (pinoFicouSemCoordenadas(msg)) {
    await pedirNovaBuscaDoPino(admin, input.organizationId, stored.id, msg);
  }
  await efeitosDaEntrada(admin, input, msg, stored.contact_id, stored.conversation_id, stored.id);
  return true;
}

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

export async function contatoConhecidoDaEntrada(
  admin: SupabaseClient,
  organizationId: string,
  channelSessionId: string | null,
  msg: ZernioInboundMessage,
): Promise<{ contactId: string; conversationId: string | null } | null> {
  const conversationLocal = channelSessionId
    ? await conversationByThread(admin, organizationId, msg.conversationId, channelSessionId)
    : null;
  if (conversationLocal) return { contactId: conversationLocal.contact_id, conversationId: conversationLocal.id };
  const contact = msg.identity.phone
    ? await encontrarContatoPorTelefone(admin, organizationId, msg.identity.phone)
    : null;
  return contact ? { contactId: contact.id, conversationId: null } : null;
}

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

  const assignment = extrairAtribuicaoMeta(msg.referral);
  if (assignment) await estamparAtribuicaoDoContato(admin, input.organizationId, contactId, assignment);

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
    canal: input.socialMessage?.platform,
  });
}

async function markConversation(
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
    at: msg.sentAt ?? new Date().toISOString(),
    canal: "zernio",
  });

}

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

async function conversationByThread(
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
  const valueLocal = identity.slice(identity.indexOf(":") + 1);
  const phoneRaw = kind === "phone" ? valueLocal : msg.identity.phone;
  const existingLocal2 = phoneRaw
    ? await encontrarContatoPorTelefone(admin, organizationId, phoneRaw)
    : null;
  const phone = existingLocal2?.phone_number
    ? canonicalPhoneBR(existingLocal2.phone_number)
    : phoneRaw
      ? canonicalPhoneBR(phoneRaw)
      : null;

  const { data, error } = await admin.rpc("fn_upsert_wa_contact", {
    p_org: organizationId,
    p_kind: kind,
    p_phone: phone,
    p_lid: kind === "lid" ? valueLocal : null,
    p_chat_id: msg.conversationId,
    p_notify: msg.identity.displayName ?? msg.identity.username ?? null,
  });
  if (error) throw new Error(`zernio_contact_upsert_failed: ${error.message}`);
  const contactId = (data as string) ?? null;
  if (!contactId) return null;

  if (msg.identity.phone && !existingLocal2?.achado_pelo_extra) {
    const phoneLocal2 = canonicalPhoneBR(msg.identity.phone);
    const { data: affectedLocal2 } = await admin
      .from("contacts")
      .update({ phone_number: phoneLocal2 })
      .eq("id", contactId)
      .is("phone_number", null)
      .select("id");
    if (((affectedLocal2 as { id: string }[] | null) ?? []).length > 0) {
      await emitirTelefoneGanho(admin, {
        organizationId,
        contactId,
        telefone: phoneLocal2,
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
    eco?: EcoDaTransmissao | null;
  },
): Promise<string | "duplicate"> {
  const { msg, eco: echoLocal } = input;
  const temAnexo = msg.attachments.length > 0;
  const primeiro = msg.attachments[0];
  const ad =
    msg.direction === "inbound" ? metadataDoAnuncio(extrairAtribuicaoMeta(msg.referral)) : {};

  const { data, error } = await admin
    .from("messages")
    .insert({
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      contact_id: input.contactId,
      channel_session_id: input.channelSessionId,
      external_id: msg.externalId,
      direction: msg.direction,
      sent_via: echoLocal ? "automation" : "external_device",
      status: msg.direction === "outbound" ? (msg.status ?? "sent") : "delivered",
      type: echoLocal ? "template" : temAnexo ? typeOfAttachment(primeiro?.type) : msg.location ? "location" : "text",
      body: echoLocal?.corpo ?? (msg.location ? corpoDaLocalizacao(msg.location) : msg.text),
      ...(echoLocal ? { template_name: echoLocal.modelo, template_language: echoLocal.idioma } : {}),
      ...(temAnexo && primeiro?.url
        ? { media_url: primeiro.url, media_mime: mimeDoAnexo(primeiro.type) }
        : {}),
      metadata: {
        ...(temAnexo
          ? { provider_attachments: msg.attachments }
          : msg.location
            ? { location: msg.location }
            : {}),
        ...ad,
        ...(echoLocal ? metadataDoEco(echoLocal) : {}),
        ...(msg.direction === "inbound" ? ancoraCtwaDaMensagem(extrairAtribuicaoMeta(msg.referral)) : {}),
      },
      ...(msg.sentAt ? { sent_at: msg.sentAt } : {}),
    })
    .select("id")
    .maybeSingle();

  if (error?.code === "23505") return "duplicate";
  if (error || !data) throw new Error(`zernio_ingest_insert_failed: ${error?.message ?? "no id"}`);

  return (data as { id: string }).id;
}

function isOfBroadcast(msg: ZernioInboundMessage): boolean {
  return msg.direction === "outbound" && (msg.sentVia === "broadcast" || !!msg.broadcastId);
}

async function echoOfBroadcast(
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

function mimeDoAnexo(typeLocal: string | undefined): string | null {
  switch (typeLocal) {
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

function typeOfAttachment(typeLocal2: string | undefined): string {
  switch (typeLocal2) {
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

export async function aplicarEdicaoZernio(
  admin: SupabaseClient,
  organizationId: string,
  editing: { externalId: string; tipo: "edited" | "deleted"; body: string | null },
): Promise<"aplicado" | "sem_alvo"> {
  const now = new Date().toISOString();
  const patch =
    editing.tipo === "deleted"
      ? { revoked_at: now }
      :
        editing.body !== null
        ? { body: editing.body, edited_at: now }
        : { edited_at: now };

  const { data } = await admin
    .from("messages")
    .update(patch)
    .eq("organization_id", organizationId)
    .eq("external_id", editing.externalId)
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
      .is("is_merged_into", null)
      .single();
    if (retryError || !winner) throw new Error("social_contact_race_failed");
    return winner.id as string;
  }
  if (error || !data) throw new Error("social_contact_create_failed");
  return data.id as string;
}

async function timestampTimeOfOutcome(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string },
  msg: ZernioInboundMessage,
): Promise<void> {
  const columns =
    msg.status === "read" ? (["delivered_at", "read_at"] as const)
    : msg.status === "delivered" ? (["delivered_at"] as const)
    : [];
  const when = msg.statusAt ?? new Date().toISOString();
  for (const column of columns) {
    const { error } = await admin
      .from("messages")
      .update({ [column]: when })
      .eq("organization_id", input.organizationId)
      .eq("channel_session_id", input.channelSessionId)
      .eq("external_id", msg.externalId)
      .is(column, null);
    if (error) {
      logger.warn("[zernio] hora do desfecho não gravada", {
        organization_id: input.organizationId,
        coluna: column,
        erro: error.message,
      });
    }
  }
}
