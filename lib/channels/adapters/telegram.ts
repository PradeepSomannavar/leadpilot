import { createAdminClient } from "@/lib/supabase/admin";

import { telegramCredsForBotId, telegramRequest } from "../bot/credentials";
import { telegramExternalId } from "../bot/webhook";
import type { ChannelAdapter, ChannelHealth, ChannelTenantScope, OutboundEnvelope, RecipientInput } from "../types";

const DESTINATION_BY_THREAD = "provider-chat";

export function telegramMessageId(externalId: string): string | null {
  const parts = externalId.split(":");
  if (parts.length !== 4 || parts[0] !== "tg") return null;
  const id = parts[3];
  return id && /^\d+$/.test(id) ? id : null;
}

export function telegramChatIdFromExternalId(externalId: string): string | null {
  const partsLocal = externalId.split(":");
  if (partsLocal.length !== 4 || partsLocal[0] !== "tg") return null;
  return partsLocal[2] || null;
}

export const telegramAdapter: ChannelAdapter = {
  provider: "telegram",

  resolveRecipient(input: RecipientInput): string | null {
    if (input.isGroup) return null;
    return DESTINATION_BY_THREAD;
  },

  isConfigured(): boolean {
    return true;
  },

  async send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }> {
    if (envelope.kind !== "text") {
      throw new Error(
        `telegram_media_not_supported: this channel doesn't send ${envelope.kind} yet (slice T2 of #3440).`,
      );
    }
    if (!envelope.body || envelope.body.trim().length === 0) {
      throw new Error("telegram_empty_body: text message without a body.");
    }

    const admin = createAdminClient();
    const creds = await telegramCredsForBotId(admin, {
      organizationId: envelope.organizationId,
      botId: envelope.sessionRef,
    });
    if (!creds) {
      throw new Error(
        "telegram_not_configured: no bot token for this connection. Reconnect in Connections › Telegram.",
      );
    }

    const chatId = envelope.providerConversationId;
    if (!chatId) {
      throw new Error(
        "telegram_no_conversation: the conversation has no chat_id; wait for the customer's first message on this bot.",
      );
    }

    const body: Record<string, unknown> = {
      chat_id: chatId,
      text: envelope.body,
      disable_web_page_preview: true,
    };
    const quoted = envelope.replyToExternalId ? telegramMessageId(envelope.replyToExternalId) : null;
    if (quoted) body.reply_to_message_id = Number(quoted);

    await envelope.beforeSend?.();

    const sent = await telegramRequest<{ message_id?: number }>(creds.token, "sendMessage", body);
    if (typeof sent?.message_id !== "number") {
      throw new Error("telegram_send_without_id: the platform accepted the sending without returning message_id.");
    }

    return { externalId: telegramExternalId(creds.botId, chatId, sent.message_id) };
  },

  async checkHealth(input: ChannelTenantScope & { sessionRef: string }): Promise<ChannelHealth> {
    const admin = createAdminClient();
    let creds: Awaited<ReturnType<typeof telegramCredsForBotId>>;
    try {
      creds = await telegramCredsForBotId(admin, {
        organizationId: input.organizationId,
        botId: input.sessionRef,
      });
    } catch {
      return { reachable: false, status: null, detail: "credencial_ilegivel" };
    }
    if (!creds) return { reachable: false, status: null, detail: "sem_credencial_para_a_sessao" };

    try {
      await telegramRequest<{ id?: number }>(creds.token, "getMe");
      return { reachable: true, status: "WORKING", detail: null };
    } catch (err) {
      const detailLocal = err instanceof Error ? err.message : "erro_desconhecido";
      if (/\b(401|404)\b/.test(detailLocal)) {
        return { reachable: true, status: "FAILED", detail: detailLocal.slice(0, 200) };
      }
      return { reachable: false, status: null, detail: detailLocal.slice(0, 200) };
    }
  },

  codes: {
    notConfigured: "telegram_not_configured",
    sendFailed: "telegram_error",
    unknownError: "telegram_unknown",
  },
};
