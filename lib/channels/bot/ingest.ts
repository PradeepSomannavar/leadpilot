import type { SupabaseClient } from "@supabase/supabase-js";

import { isConversationChannel } from "@/lib/channels/conversation-channels";
import { logger } from "@/lib/logger";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { markConversationWithMessage } from "../mark-conversation";
import { applyPostInboundEffects } from "../post-entry";
import { readTelegramUpdate, telegramIdentity, type TelegramInbound } from "./webhook";

export const TELEGRAM_CHANNEL = "telegram";

export interface TelegramIngestResult {
  status: "ingested" | "duplicate" | "ignored";
  conversationId?: string;
  messageId?: string;
  reason?: string;
}

export async function ingestTelegramInbound(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    channelSessionId: string;
    payload: unknown;
  },
): Promise<TelegramIngestResult> {
  const base = () =>
    admin
      .from("channel_sessions")
      .select("telegram_bot_id, provider")
      .eq("organization_id", input.organizationId)
      .eq("id", input.channelSessionId);
  const { data: session, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) throw new Error("telegram_session_lookup_failed");
  const row = session as { telegram_bot_id?: string | null; provider?: string | null } | null;
  const botId = row?.telegram_bot_id ?? null;
  if (!row || row.provider !== "telegram" || !botId) {
    return { status: "ignored", reason: "canal_desconhecido" };
  }

  const read = readTelegramUpdate(input.payload, botId);
  if (!read.ok) return { status: "ignored", reason: read.detalhe };
  const msg = read.update;

  if (!isConversationChannel(TELEGRAM_CHANNEL)) {
    logger.error("telegram: canal sem valor correspondente no banco — conversa não atualizada", {
      organization_id: input.organizationId,
      detalhe: "falta o valor no CHECK de conversations.channel (migration)",
    });
    return { status: "ignored", reason: "canal_desconhecido" };
  }

  const identity = telegramIdentity(botId, msg.userId);
  const contactId = await upsertContact(admin, input.organizationId, identity, msg.displayName);
  const conversationId = await upsertConversation(admin, {
    organizationId: input.organizationId,
    contactId,
    channelSessionId: input.channelSessionId,
    chatId: msg.chatId,
  });

  const inserted = await insertMessage(admin, {
    organizationId: input.organizationId,
    conversationId,
    contactId,
    channelSessionId: input.channelSessionId,
    msg,
  });
  if (inserted === "duplicate") return { status: "duplicate", conversationId };

  await markConversationWithMessage(admin, {
    organizationId: input.organizationId,
    conversationId,
    direction: "inbound",
    preview: msg.text.slice(0, 200),
    at: msg.sentAt,
    canal: TELEGRAM_CHANNEL,
  });

  await applyPostInboundEffects(admin, {
    organizationId: input.organizationId,
    contactId,
    conversationId,
    messageId: inserted,
    channelSessionId: input.channelSessionId,
    texto: msg.text,
    nomeDoContato: msg.displayName,
    origem: "telegram_webhook",
    canal: TELEGRAM_CHANNEL,
  });

  return { status: "ingested", conversationId, messageId: inserted };
}

async function upsertContact(
  admin: SupabaseClient,
  organizationId: string,
  identity: string,
  name: string | null,
): Promise<string> {
  const { data: existing, error: readError } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("social_identity", identity)
    .is("is_merged_into", null)
    .maybeSingle();
  if (readError) throw new Error("telegram_contact_lookup_failed");
  if (existing) return (existing as { id: string }).id;

  const { data, error } = await admin
    .from("contacts")
    .insert({
      organization_id: organizationId,
      social_identity: identity,
      name,
      display_name: name,
      source: "telegram",
    })
    .select("id")
    .single();

  if (error?.code === "23505") {
    const { data: winner, error: retryError } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("social_identity", identity)
      .is("is_merged_into", null)
      .single();
    if (retryError || !winner) throw new Error("telegram_contact_race_failed");
    return (winner as { id: string }).id;
  }
  if (error || !data) throw new Error("telegram_contact_create_failed");
  return (data as { id: string }).id;
}

async function upsertConversation(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    contactId: string;
    channelSessionId: string;
    chatId: string;
  },
): Promise<string> {
  const { data, error } = await admin.rpc("fn_upsert_wa_conversation" as never, {
    p_org: input.organizationId,
    p_contact: input.contactId,
    p_session: input.channelSessionId,
  } as never);
  if (error || !data) throw new Error("telegram_conversation_upsert_failed");
  const conversationId = data as string;

  const { error: updateError } = await admin
    .from("conversations")
    .update({ channel: TELEGRAM_CHANNEL, provider_conversation_id: input.chatId })
    .eq("organization_id", input.organizationId)
    .eq("id", conversationId);
  if (updateError) {
    throw new Error(`telegram_conversation_update_failed: ${updateError.code ?? ""}`.trim());
  }

  return conversationId;
}

async function insertMessage(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    channelSessionId: string;
    msg: TelegramInbound;
  },
): Promise<string | "duplicate"> {
  const { error, data } = await admin
    .from("messages")
    .insert({
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      contact_id: input.contactId,
      channel_session_id: input.channelSessionId,
      external_id: input.msg.externalId,
      direction: "inbound",
      sent_via: "external_device",
      status: "delivered",
      type: "text",
      body: input.msg.text,
      metadata: { telegram_chat_id: input.msg.chatId, telegram_user_id: input.msg.userId },
      sent_at: input.msg.sentAt,
    })
    .select("id")
    .maybeSingle();

  if (error?.code === "23505") return "duplicate";
  if (error || !data) throw new Error(`telegram_ingest_insert_failed: ${error?.message ?? "no id"}`);
  return (data as { id: string }).id;
}
