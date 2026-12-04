import { wahaContactPayload } from "@/lib/waha/contact-card";
import { fetchWahaMedia } from "@/lib/messaging/media/waha-source";
import { getWahaClient } from "@/lib/waha/client";
import { wahaSendPlanFor } from "@/lib/waha/media-send";
import {
  numeroTemContaNoWhatsapp,
  resolveCanonicalCusChatId,
  resolvePhoneJidDigitsForCall,
  resolveWhatsappIdForContactCard,
} from "@/lib/waha/resolve-contact-whatsapp-id";
import {
  bareWaMessageId,
  canonicalWahaExternalId,
  chatIdFromWaMessageId,
  parseWahaMessageId,
  wahaEchoExternalIds,
} from "@/lib/waha/message-id";
import { consultarNomeDaAgenda } from "@/lib/contacts/nome-da-agenda";
import { marcarConversaComoLida, resolveWahaChatId } from "@/lib/waha/send";
import type { FetchedMedia } from "@/lib/messaging/media/types";
import { DETALHE_CREDENCIAL_RECUSADA } from "../health";
import type { ChannelAdapter, ChannelHealth, OutboundEnvelope, PublishStatusInput, RecipientInput } from "../types";

export function statusHttpDoErroWaha(msg: string): number | null {
  const m = /^waha_(?:[a-z]+_)?(\d{3})\b/.exec(msg);
  return m ? Number(m[1]) : null;
}

function addressOfMessage(input: { recipient: string | null; externalId: string }) {
  const client = getWahaClient();
  if (!client) throw new Error("waha_not_configured");
  const chatId = chatIdFromWaMessageId(input.externalId) ?? input.recipient;
  if (!chatId) throw new Error("recipient_unavailable");
  return { client, chatId, messageId: idCompleteOfMessage(input.externalId, chatId) };
}

function idCompleteOfMessage(externalId: string, chatId: string): string {
  return externalId.includes("_") ? externalId : `true_${chatId}_${bareWaMessageId(externalId)}`;
}

export const wahaAdapter: ChannelAdapter = {
  provider: "waha",

  resolveRecipient(input: RecipientInput): string | null {
    return resolveWahaChatId(input);
  },

  echoExternalIds(input: { externalId: string; recipient: string }): string[] {
    return wahaEchoExternalIds(input.externalId, input.recipient);
  },

  canonicalExternalId(externalId: string): string {
    return canonicalWahaExternalId(externalId);
  },

  isConfigured(): boolean {
    return getWahaClient() !== null;
  },

  codes: {
    notConfigured: "waha_not_configured",
    sendFailed: "waha_error",
    unknownError: "waha_unknown",
  },

  async fetchProfilePictureUrl(input: {
    sessionRef: string;
    recipient: string;
  }): Promise<string | null> {
    const client = getWahaClient();
    if (!client) return null;
    return client.getProfilePictureUrl(input.sessionRef, input.recipient);
  },

  async resolvePhoneForIdentity(input: {
    sessionRef: string;
    identity: string;
  }): Promise<string | null> {
    if (!input.identity.startsWith("lid:")) return null;
    const client = getWahaClient();
    if (!client) return null;
    return client.resolvePhoneForLid(input.sessionRef, input.identity.slice("lid:".length));
  },

  async resolveRegisteredPhone(input: { sessionRef: string; phone: string }): Promise<string | null> {
    const client = getWahaClient();
    if (!client) return null;
    return resolvePhoneJidDigitsForCall(client, input.sessionRef, input.phone);
  },

  async numeroTemConta(input: { sessionRef: string; phone: string }): Promise<boolean | null> {
    const client = getWahaClient();
    if (!client) return null;
    return numeroTemContaNoWhatsapp(client, input.sessionRef, input.phone);
  },

  async resolveAddressBookName(input: {
    sessionRef: string;
    phone: string | null;
    lid: string | null;
  }): Promise<{ agenda: string | null; perfil: string | null } | null> {
    const client = getWahaClient();
    if (!client) return null;
    return consultarNomeDaAgenda(
      (contactId) => client.getContact(input.sessionRef, contactId),
      input.phone,
      input.lid,
    );
  },

  async signalTyping(input: { sessionRef: string; recipient: string }): Promise<void> {
    const client = getWahaClient();
    if (!client) return;
    await client.setPresence(input.sessionRef, input.recipient, "typing");
  },

  async editMessage(input: {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
    text: string;
  }): Promise<void> {
    const { client, chatId, messageId } = addressOfMessage(input);
    await client.editMessage(input.sessionRef, chatId, messageId, input.text);
  },

  async sendReaction(input: { sessionRef: string; recipient: string | null; externalId: string; emoji: string }): Promise<{ externalId: null }> {
    const { client, messageId } = addressOfMessage(input);
    await client.sendReaction(input.sessionRef, messageId, input.emoji);
    return { externalId: null };
  },

  async revokeMessage(input: {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
  }): Promise<void> {
    const { client, chatId, messageId } = addressOfMessage(input);
    await client.deleteMessage(input.sessionRef, chatId, messageId);
  },

  async checkHealth(input: { sessionRef: string }): Promise<ChannelHealth> {
    const client = getWahaClient();
    if (!client) return { reachable: false, status: null, detail: "transporte_nao_configurado" };
    try {
      const r = await client.getSessionQr(input.sessionRef);
      return { reachable: true, status: r.status ?? null, detail: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "erro_desconhecido";
      const http = statusHttpDoErroWaha(msg);

      if (http === 404) return { reachable: true, status: "STOPPED", detail: null };

      if (http === 401 || http === 403) {
        return { reachable: false, status: null, detail: DETALHE_CREDENCIAL_RECUSADA };
      }

      return { reachable: false, status: null, detail: msg.slice(0, 200) };
    }
  },

  async listPhonebook(input: { sessionRef: string; limit: number; offset: number }) {
    const client = getWahaClient();
    if (!client) throw new Error("waha_not_configured");
    return client.listarAgendaDoAparelho(input.sessionRef, {
      limit: input.limit,
      offset: input.offset,
    });
  },

  async listGroups(input: { sessionRef: string }) {
    const client = getWahaClient();
    if (!client) throw new Error("waha_not_configured");
    return client.listarGrupos(input.sessionRef);
  },

  async setGroupIntake(input: { sessionRef: string; receive: boolean }) {
    const client = getWahaClient();
    if (!client) return false;
    return client.definirRecebimentoDeGrupos(input.sessionRef, input.receive);
  },

  async fetchInboundMedia(input: {
    sessionRef: string;
    url: string;
    hintMime?: string | null;
  }): Promise<FetchedMedia> {
    return fetchWahaMedia(input.url, input.hintMime ?? null);
  },

  async publishStatus(
    input: PublishStatusInput,
  ): Promise<{ externalId: string | null; incerto?: true }> {
    const client = getWahaClient();
    if (!client) throw new Error("waha_not_configured");
    try {
      const res = await client.sendStatusImage(input.sessionRef, {
        mimetype: input.imagem.mime,
        data: input.imagem.base64,
        ...(input.legenda ? { caption: input.legenda } : {}),
        ...(input.publico.tipo === "contatos"
          ? { contacts: input.publico.numeros.map((number) => `${number}@c.us`) }
          : {}),
      });
      return { externalId: parseWahaMessageId(res) };
    } catch (error) {
      const http = statusHttpDoErroWaha(error instanceof Error ? error.message : "");
      if (http === null || http >= 500) return { externalId: null, incerto: true };
      if (input.publico.tipo === "todos" && (http === 400 || http === 422)) {
        throw new Error(
          "publico_indisponivel: WhatsApp doesn't have this number's contact list. Check that \"Keep history\" is on in the Connections Hub. If the number was paired before that, the list may not exist yet: enter the contacts one by one.",
        );
      }
      throw new Error(
        `publicacao_recusada: WhatsApp refused this post (HTTP ${http}). Check the image and the number's connection.`,
      );
    }
  },

  async send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }> {
    const client = getWahaClient();
    if (!client) return { externalId: null };

    const to = await resolveCanonicalCusChatId(client, envelope.sessionRef, envelope.to);

    let res: unknown;
    if (envelope.kind === "contact" && envelope.contact) {
      const resolvedId = await resolveWhatsappIdForContactCard(
        client,
        envelope.sessionRef,
        envelope.contact.phoneNumber,
      );
      const contact = wahaContactPayload(
        envelope.contact.fullName,
        envelope.contact.phoneNumber,
        resolvedId ?? envelope.contact.whatsappId,
      );
      await envelope.beforeSend?.();
      res = await client.sendContactVcard(envelope.sessionRef, to, [contact]);
    } else if (envelope.media) {
      await envelope.beforeSend?.();
      res = await client.sendMedia(
        envelope.sessionRef,
        to,
        wahaSendPlanFor(envelope.kind, envelope.media),
      );
    } else {
      await envelope.beforeSend?.();
      res = await client.sendMessage(
        envelope.sessionRef,
        to,
        envelope.body ?? "",
        envelope.replyToExternalId ? idCompleteOfMessage(envelope.replyToExternalId, to) : null,
      );
    }

    void marcarConversaComoLida({
      organizationId: envelope.organizationId,
      sessionName: envelope.sessionRef,
      chatId: to,
    });

    return { externalId: parseWahaMessageId(res) };
  },
};
