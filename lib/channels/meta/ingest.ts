import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import {
  pausarIaPorAtendimentoManual,
  type FalhaDaPausa,
  type MotivoDaPausaNaoGravada,
} from "@/lib/escalacao/atendimento-manual";
import { estamparAtribuicaoDoContato, metadataDoAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { ancoraCtwaDaMensagem } from "@/lib/leads/prova-meta-lead-submitted";
import {
  ehNumeroInternoDeAviso,
  registrarMensagemIgnorada,
} from "@/lib/escalacao/numero-interno-de-aviso";
import { consumirRespostaDoSuporteNoWhatsApp } from "@/lib/escalacao/resposta-whatsapp-ao-caso";
import { logger } from "@/lib/logger";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { extrairAtribuicaoMeta } from "../atribuicao-de-anuncio-oficial";
import { aplicarEfeitosPosEntrada } from "../pos-entrada";
import { encontrarContatoPorTelefone, encontrarContatoPorTelefoneComAnonimizacao } from "../contato-por-telefone";
import { marcarConversaComMensagem } from "../marcar-conversa";
import { gravarReacaoDeMensagem } from "../reacao";
import { canonicalPhoneBR, phoneLookupVariants } from "../phone-variants";
import type { ChannelTenantScope } from "../types";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import type {
  AppContactSyncEvent,
  InboundMessageEvent,
  OutboundEchoEvent,
  ReactionEvent,
} from "./webhook";
import { MOTIVO_CONTATO_ANONIMIZADO, MOTIVO_TITULAR_APAGADO, type ApagadosNoLote } from "./titular-apagado";

type Admin = SupabaseClient;

export type IngestOutcome =
  | {
      status: "ingested";
      messageId: string;
      conversationId: string;
      pausaDaIANaoGravada?: MotivoDaPausaNaoGravada;
    }
  | { status: "duplicate" }
  | { status: "no_session" }
  | { status: "ignored"; reason: string }
  | { status: "synced"; contactId: string }
  | { status: "failed"; reason: string };

async function sessionByPhoneNumberId(
  admin: Admin,
  organizationId: string,
  phoneNumberId: string,
) {
  const base = () =>
    admin
      .from("channel_sessions")
      .select("id, organization_id")
      .eq("organization_id", organizationId)
      .eq("meta_phone_number_id", phoneNumberId);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `sessao_do_numero: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }
  return data;
}

async function findContactByVariants(
  admin: Admin,
  orgId: string,
  waId: string,
): Promise<{ id: string; phone_number: string } | null> {
  return encontrarContatoPorTelefone(admin as never, orgId, waId);
}

function bodyOfPreview(e: InboundMessageEvent | OutboundEchoEvent): string | null {
  return e.type === "contact" ? (e.sharedContact?.name ?? e.text) : e.text;
}

function previewOf(e: InboundMessageEvent): string {
  return previaDaMensagem(bodyOfPreview(e), e.type);
}

export async function ingestMetaInbound(
  admin: Admin,
  e: InboundMessageEvent,
  owner: ChannelTenantScope & {
    channelSessionId?: string;
  },
): Promise<IngestOutcome> {
  let session: { id: string; organization_id: string } | null;
  if (owner.channelSessionId) {
    session = { id: owner.channelSessionId, organization_id: owner.organizationId };
  } else {
    try {
      session = await sessionByPhoneNumberId(admin, owner.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  if (!session) return { status: "no_session" };

  const orgId = session.organization_id;

  if (
    await consumirRespostaDoSuporteNoWhatsApp(admin, {
      organizationId: orgId,
      channelSessionId: session.id,
      identidade: {
        kind: "phone",
        phone: `+${e.from.replace(/\D/g, "")}`,
        lid: null,
      },
      direction: "inbound",
      texto: e.text,
      externalId: e.externalId,
    })
  ) {
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const existing = await findContactByVariants(admin, orgId, e.from);
  const phone = existing?.phone_number
    ? canonicalPhoneBR(existing.phone_number)
    : canonicalPhoneBR(`+${e.from.replace(/\D/g, "")}`);

  const { data: contactId, error: errorContact } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: phone,
      p_lid: null,
      p_chat_id: e.from,
      p_notify: e.profileName,
    } as never,
  );
  if (errorContact || !contactId) {
    return { status: "failed", reason: `contato: ${errorContact?.message ?? "no id"}` };
  }

  const assignment = extrairAtribuicaoMeta(e.referral);
  if (assignment) await estamparAtribuicaoDoContato(admin, orgId, contactId as string, assignment);

  const { data: conversationId, error: errorConversation } = await admin.rpc(
    "fn_upsert_wa_conversation" as never,
    { p_org: orgId, p_contact: contactId as string, p_session: session.id } as never,
  );
  if (errorConversation || !conversationId) {
    return { status: "failed", reason: `conversa: ${errorConversation?.message ?? "no id"}` };
  }

  const nameOfFile = nomeDeArquivoLimpo(e.media?.filename);
  const { data: inserted, error: errorInsert } = await admin
    .from("messages")
    .insert({
      organization_id: orgId,
      conversation_id: conversationId as string,
      channel_session_id: session.id,
      contact_id: contactId as string,
      direction: "inbound",
      status: "delivered",
      type: e.type === "text" ? "text" : e.type,
      body: e.type === "contact" ? (e.sharedContact?.name ?? e.text) : e.text,
      external_id: e.externalId,
      media_url: e.media ? `meta-media:${e.media.id}` : null,
      media_mime: e.media?.mime ?? null,
      sent_at: e.sentAt.toISOString(),
      metadata: {
        ...ancoraCtwaDaMensagem(assignment),
        ...(e.media ? { meta_media_id: e.media.id, voice: e.media.voice } : {}),
        ...(nameOfFile ? { media_filename: nameOfFile } : {}),
        ...(e.sharedContact ? { shared_contact: e.sharedContact } : {}),
        ...metadataDoAnuncio(assignment),
      },
    })
    .select("id")
    .maybeSingle();

  if (errorInsert) {
    if (errorInsert.code === "23505") return { status: "duplicate" };
    return { status: "failed", reason: `mensagem: ${errorInsert.message}` };
  }

  await marcarConversaComMensagem(admin, {
    organizationId: orgId,
    conversationId: conversationId as string,
    direction: "inbound",
    preview: previewOf(e),
    at: e.sentAt.toISOString(),
    canal: "meta",
  });

  const messageId = (inserted as { id: string } | null)?.id ?? "";
  if (e.media && messageId) {
    const { error: errorPersistence } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: messageId,
      p_payload: { message_id: messageId, conversation_id: conversationId as string },
      p_metadata: { source: "meta_webhook" },
      p_organization_id: orgId,
    } as never);
    if (errorPersistence) {
      console.error(
        "[meta.ingest] emit media.persist_requested failed",
        errorPersistence.message,
      );
    }
  }
  await aplicarEfeitosPosEntrada(admin, {
    organizationId: orgId,
    contactId: contactId as string,
    conversationId: conversationId as string,
    messageId: messageId || null,
    channelSessionId: session.id,
    texto: e.text ?? null,
    nomeDoContato: e.profileName ?? null,
    origem: "meta_webhook",
  });

  return {
    status: "ingested",
    messageId,
    conversationId: conversationId as string,
  };
}

function previewOfEcho(e: OutboundEchoEvent): string {
  return previaDaMensagem(bodyOfPreview(e), e.type);
}

export async function ingestMetaEcho(
  admin: Admin,
  e: OutboundEchoEvent,
  ownerLocal: ChannelTenantScope & {
    channelSessionId?: string;
  },
): Promise<IngestOutcome> {
  let sessionLocal: { id: string; organization_id: string } | null;
  if (ownerLocal.channelSessionId) {
    sessionLocal = { id: ownerLocal.channelSessionId, organization_id: ownerLocal.organizationId };
  } else {
    try {
      sessionLocal = await sessionByPhoneNumberId(admin, ownerLocal.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  if (!sessionLocal) return { status: "no_session" };

  const orgId = sessionLocal.organization_id;
  const phoneLocal = `+${e.to.replace(/\D/g, "")}`;

  if (await ehNumeroInternoDeAviso(admin, orgId, { kind: "phone", phone: phoneLocal, lid: null })) {
    await registrarMensagemIgnorada(admin, orgId, { direction: "outbound", sessionId: sessionLocal.id });
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const existingLocal = await findContactByVariants(admin, orgId, e.to);
  const phone = existingLocal?.phone_number
    ? canonicalPhoneBR(existingLocal.phone_number)
    : canonicalPhoneBR(phoneLocal);

  const { data: contactId, error: errorContactLocal } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: phone,
      p_lid: null,
      p_chat_id: e.to,
      p_notify: null,
    } as never,
  );
  if (errorContactLocal || !contactId) {
    return { status: "failed", reason: `contato: ${errorContactLocal?.message ?? "no id"}` };
  }

  const { data: conversationId, error: errorConversationLocal } = await admin.rpc(
    "fn_upsert_wa_conversation" as never,
    { p_org: orgId, p_contact: contactId as string, p_session: sessionLocal.id } as never,
  );
  if (errorConversationLocal || !conversationId) {
    return { status: "failed", reason: `conversa: ${errorConversationLocal?.message ?? "no id"}` };
  }

  const nameOfFileLocal = nomeDeArquivoLimpo(e.media?.filename);
  const { data: insertedLocal, error: errorInsertLocal } = await admin
    .from("messages")
    .insert({
      organization_id: orgId,
      conversation_id: conversationId as string,
      channel_session_id: sessionLocal.id,
      contact_id: contactId as string,
      direction: "outbound",
      status: "sent",
      sent_via: "external_device",
      type: e.type === "text" ? "text" : e.type,
      body: e.type === "contact" ? (e.sharedContact?.name ?? e.text) : e.text,
      external_id: e.externalId,
      media_url: e.media ? `meta-media:${e.media.id}` : null,
      media_mime: e.media?.mime ?? null,
      sent_at: e.sentAt.toISOString(),
      metadata: {
        from_business_app: true,
        ...(e.media ? { meta_media_id: e.media.id, voice: e.media.voice } : {}),
        ...(nameOfFileLocal ? { media_filename: nameOfFileLocal } : {}),
        ...(e.sharedContact ? { shared_contact: e.sharedContact } : {}),
      },
    })
    .select("id")
    .maybeSingle();

  if (errorInsertLocal) {
    if (errorInsertLocal.code === "23505") return { status: "duplicate" };
    return { status: "failed", reason: `mensagem: ${errorInsertLocal.message}` };
  }

  await marcarConversaComMensagem(admin, {
    organizationId: orgId,
    conversationId: conversationId as string,
    direction: "outbound",
    preview: previewOfEcho(e),
    at: e.sentAt.toISOString(),
    canal: "meta",
  });

  const messageId = (insertedLocal as { id: string } | null)?.id ?? "";
  if (e.media && messageId) {
    const { error: errorPersistenceLocal } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: messageId,
      p_payload: { message_id: messageId, conversation_id: conversationId as string },
      p_metadata: { source: "meta_webhook_echo" },
      p_organization_id: orgId,
    } as never);
    if (errorPersistenceLocal) {
      logger.warn("[meta.ingest] eco: emit media.persist_requested falhou", {
        organization_id: orgId,
        erro: errorPersistenceLocal.message,
      });
    }
  }

  let pauseOfAiNotStored: MotivoDaPausaNaoGravada | undefined;
  await pausarIaPorAtendimentoManual(admin, {
    organizationId: orgId,
    conversationId: conversationId as string,
    canal: "meta",
    avisar: (failure) => {
      pauseOfAiNotStored = failure.motivo;
      return notifyPauseNotStored(failure);
    },
  });

  await audit({
    action: "message.sent",
    organizationId: orgId,
    resourceType: "message",
    metadata: {
      message_id: messageId || null,
      conversation_id: conversationId as string,
      type: e.type,
      external_id: e.externalId,
      from_business_app: true,
    },
  });

  return {
    status: "ingested",
    messageId,
    conversationId: conversationId as string,
    ...(pauseOfAiNotStored ? { pausaDaIANaoGravada: pauseOfAiNotStored } : {}),
  };
}

function notifyPauseNotStored(failureLocal: FalhaDaPausa): Promise<void> {
  return audit({
    action: "ai.pausa_nao_gravada",
    organizationId: failureLocal.organizationId,
    resourceType: "conversation",
    resourceId: failureLocal.conversationId,
    metadata: {
      canal: failureLocal.canal ?? "meta",
      motivo: failureLocal.motivo,
      detalhe: failureLocal.detalhe ?? null,
    },
  });
}

export async function ingestMetaAppContactSync(
  admin: Admin,
  e: AppContactSyncEvent,
  ownerLocal2: ChannelTenantScope & {
    channelSessionId?: string;
  },
  deletedItemsInBatch?: ApagadosNoLote,
): Promise<IngestOutcome> {
  const nameLocal = e.name?.trim() ?? "";
  if (!nameLocal) return { status: "ignored", reason: "sem_nome" };

  let sessionLocal2: { id: string; organization_id: string } | null;
  if (ownerLocal2.channelSessionId) {
    sessionLocal2 = { id: ownerLocal2.channelSessionId, organization_id: ownerLocal2.organizationId };
  } else {
    try {
      sessionLocal2 = await sessionByPhoneNumberId(admin, ownerLocal2.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  if (!sessionLocal2) return { status: "no_session" };

  const orgId = sessionLocal2.organization_id;
  const phoneLocal2 = `+${e.phone.replace(/\D/g, "")}`;

  if (await ehNumeroInternoDeAviso(admin, orgId, { kind: "phone", phone: phoneLocal2, lid: null })) {
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const phoneCanonical = canonicalPhoneBR(phoneLocal2);
  if (deletedItemsInBatch) {
    if (deletedItemsInBatch.has(phoneCanonical)) {
      return { status: "ignored", reason: MOTIVO_TITULAR_APAGADO };
    }
  } else {
    const { data: deleted, error: errorDeleted } = await admin.rpc(
      "fn_titular_apagado_a_pedido" as never,
      { p_org: orgId, p_telefone: phoneCanonical, p_lid: null } as never,
    );
    if (errorDeleted || typeof deleted !== "boolean") {
      return {
        status: "failed",
        reason: `titular_apagado: ${errorDeleted?.message ?? "response without a boolean"}`,
      };
    }
    if (deleted) return { status: "ignored", reason: MOTIVO_TITULAR_APAGADO };
  }

  const existingLocal2 = await encontrarContatoPorTelefoneComAnonimizacao(admin, orgId, e.phone);
  if (existingLocal2?.is_anonymized) return { status: "ignored", reason: MOTIVO_CONTATO_ANONIMIZADO };
  const phone = existingLocal2?.phone_number
    ? canonicalPhoneBR(existingLocal2.phone_number)
    : canonicalPhoneBR(phoneLocal2);

  const { data: contactId, error: errorContactLocal2 } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: phone,
      p_lid: null,
      p_chat_id: e.phone,
      p_notify: null,
    } as never,
  );
  if (errorContactLocal2 || !contactId) {
    return { status: "failed", reason: `contato: ${errorContactLocal2?.message ?? "no id"}` };
  }

  const { error: errorName } = await admin
    .from("contacts")
    .update({ address_book_name: nameLocal.slice(0, 200) })
    .eq("id", contactId as string)
    .eq("organization_id", orgId)
    .eq("is_anonymized", false);
  if (errorName) {
    return { status: "failed", reason: `nome_da_agenda: ${errorName.message}` };
  }

  return { status: "synced", contactId: contactId as string };
}

export async function ingestMetaReaction(
  admin: Admin,
  e: ReactionEvent,
  ownerLocal3: ChannelTenantScope & {
    channelSessionId?: string;
  },
): Promise<IngestOutcome> {
  let sessionLocal3: { id: string; organization_id: string } | null;
  if (ownerLocal3.channelSessionId) {
    sessionLocal3 = { id: ownerLocal3.channelSessionId, organization_id: ownerLocal3.organizationId };
  } else {
    try {
      sessionLocal3 = await sessionByPhoneNumberId(admin, ownerLocal3.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  if (!sessionLocal3) return { status: "no_session" };
  const orgId = sessionLocal3.organization_id;

  if (
    await ehNumeroInternoDeAviso(admin, orgId, {
      kind: "phone",
      phone: `+${e.from.replace(/\D/g, "")}`,
      lid: null,
    })
  ) {
    await registrarMensagemIgnorada(admin, orgId, { direction: "inbound", sessionId: sessionLocal3.id });
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const outcome = await gravarReacaoDeMensagem(admin, {
    organizationId: orgId,
    channelSessionId: sessionLocal3.id,
    externalId: e.externalId,
    alvoExternalId: e.targetExternalId,
    candidatosDoAlvo: [e.targetExternalId],
    sufixoDoAlvo: null,
    emoji: e.emoji,
    author: e.from,
    direction: "inbound",
    sentAt: e.sentAt.toISOString(),
    sentVia: null,
    canal: "meta",
  });

  if (outcome.status === "falha") return { status: "failed", reason: outcome.motivo };
  if (outcome.status === "sem_alvo") return { status: "ignored", reason: "reacao_sem_alvo" };
  if (outcome.status === "duplicada") return { status: "duplicate" };
  return {
    status: "ingested",
    messageId: outcome.status === "gravada" ? (outcome.messageId ?? "") : "",
    conversationId: outcome.conversationId,
  };
}
