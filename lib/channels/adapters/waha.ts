/**
 * Adapter WAHA — o primeiro `ChannelAdapter`, e de propósito o mais burro
 * possível:
 */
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

/** O HTTP que o WAHA devolveu, lido do PREFIXO da mensagem de erro. */
export function statusHttpDoErroWaha(msg: string): number | null {
  const m = /^waha_(?:[a-z]+_)?(\d{3})\b/.exec(msg);
  return m ? Number(m[1]) : null;
}

/** O envio NOWEB grava só a cauda do id; o webhook grava o id completo. */
function enderecoDaMensagem(input: { recipient: string | null; externalId: string }) {
  const client = getWahaClient();
  if (!client) throw new Error("waha_not_configured");
  const chatId = chatIdFromWaMessageId(input.externalId) ?? input.recipient;
  if (!chatId) throw new Error("recipient_unavailable");
  return { client, chatId, messageId: idCompletoDaMensagem(input.externalId, chatId) };
}

/** O id que a API do WAHA pede (editar, apagar, citar) é o COMPLETO. */
function idCompletoDaMensagem(externalId: string, chatId: string): string {
  return externalId.includes("_") ? externalId : `true_${chatId}_${bareWaMessageId(externalId)}`;
}

export const wahaAdapter: ChannelAdapter = {
  provider: "waha",

  resolveRecipient(input: RecipientInput): string | null {
    return resolveWahaChatId(input);
  },

  /**
   * As formas que o eco do nosso envio pode ter gravado. A regra mora em
   * `wahaEchoExternalIds` (`lib/waha/message-id.ts`) porque o reenvio do watchdog …
   */
  echoExternalIds(input: { externalId: string; recipient: string }): string[] {
    return wahaEchoExternalIds(input.externalId, input.recipient);
  },

  /**
   * A forma canônica de `messages.external_id`: a CAUDA do id (`3EB0…`) em
   * conversa individual, o id INTACTO em grupo — a que o eco grava em cada um …
   */
  canonicalExternalId(externalId: string): string {
    return canonicalWahaExternalId(externalId);
  },

  // Mesmo pre-check que o handler já fazia com `getWahaClient() !== null`,
  // movido para trás do seam.
  isConfigured(): boolean {
    return getWahaClient() !== null;
  },

  // `unknownError` é gravado em `messages.error_message` quando o throw não é
  // um `Error` — valor observável no banco, por isso ele ATRAVESSA o seam com o …
  codes: {
    notConfigured: "waha_not_configured",
    sendFailed: "waha_error",
    unknownError: "waha_unknown",
  },

  // A URL vem assinada pelo CDN do WhatsApp e EXPIRA (~9 dias, medido). Quem
  // chama baixa e persiste; guardar a URL faria a foto sumir sozinha depois.
  async fetchProfilePictureUrl(input: {
    sessionRef: string;
    recipient: string;
  }): Promise<string | null> {
    const client = getWahaClient();
    if (!client) return null;
    return client.getProfilePictureUrl(input.sessionRef, input.recipient);
  },

  /** `lid:123…` → `+5959…`, quando a tabela de tradução do canal já souber. */
  async resolvePhoneForIdentity(input: {
    sessionRef: string;
    identity: string;
  }): Promise<string | null> {
    if (!input.identity.startsWith("lid:")) return null;
    const client = getWahaClient();
    if (!client) return null;
    return client.resolvePhoneForLid(input.sessionRef, input.identity.slice("lid:".length));
  },

  /**
   * `check-exists` nas duas grafias do nono dígito; só JID de telefone serve
   * (ver `phoneJidDigitsFromCheckResult`). Transporte não configurado é `null`.
   */
  async resolveRegisteredPhone(input: { sessionRef: string; phone: string }): Promise<string | null> {
    const client = getWahaClient();
    if (!client) return null;
    return resolvePhoneJidDigitsForCall(client, input.sessionRef, input.phone);
  },

  /**
   * `check-exists` em todas as grafias; transporte não configurado é `null`
   * ("não deu para saber"), nunca `false`.
   */
  async numeroTemConta(input: { sessionRef: string; phone: string }): Promise<boolean | null> {
    const client = getWahaClient();
    if (!client) return null;
    return numeroTemContaNoWhatsapp(client, input.sessionRef, input.phone);
  },

  /**
   * Agenda do aparelho primeiro (`name`), apelido do perfil se a agenda não
   * tiver.
   */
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

  /** "digitando…" no aparelho do cliente, antes da 1ª bolha do turno da IA. */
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
    const { client, chatId, messageId } = enderecoDaMensagem(input);
    await client.editMessage(input.sessionRef, chatId, messageId, input.text);
  },

  async sendReaction(input: { sessionRef: string; recipient: string | null; externalId: string; emoji: string }): Promise<{ externalId: null }> {
    const { client, messageId } = enderecoDaMensagem(input);
    await client.sendReaction(input.sessionRef, messageId, input.emoji);
    // O WAHA não retorna id próprio: o webhook é a fonte da linha persistida.
    return { externalId: null };
  },

  async revokeMessage(input: {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
  }): Promise<void> {
    const { client, chatId, messageId } = enderecoDaMensagem(input);
    await client.deleteMessage(input.sessionRef, chatId, messageId);
  },

  /** Pergunta ao transporte se a conexão está de pé. */
  async checkHealth(input: { sessionRef: string }): Promise<ChannelHealth> {
    const client = getWahaClient();
    if (!client) return { reachable: false, status: null, detail: "transporte_nao_configurado" };
    try {
      const r = await client.getSessionQr(input.sessionRef);
      return { reachable: true, status: r.status ?? null, detail: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "erro_desconhecido";
      const http = statusHttpDoErroWaha(msg);

      // Sessão não existe no transporte → parada. É o único desfecho em que
      // dá para AFIRMAR o estado da sessão a partir de um erro.
      if (http === 404) return { reachable: true, status: "STOPPED", detail: null };

      // A chave foi recusada. Não é o estado da sessão que está em jogo — é o
      // acesso ao transporte inteiro, e enquanto durar NENHUMA conexão …
      if (http === 401 || http === 403) {
        return { reachable: false, status: null, detail: DETALHE_CREDENCIAL_RECUSADA };
      }

      return { reachable: false, status: null, detail: msg.slice(0, 200) };
    }
  },

  /** Uma PÁGINA da agenda do aparelho pareado (`GET /api/contacts/all`) — #2736. */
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

  /** Baixa o anexo que o cliente mandou. */
  async fetchInboundMedia(input: {
    sessionRef: string;
    url: string;
    hintMime?: string | null;
  }): Promise<FetchedMedia> {
    // Devolve o objeto INTEIRO, sem remontar campo a campo: `FetchedMedia` é o
    // mesmo tipo dos dois lados, e reconstruí-lo faria a próxima adição de …
    return fetchWahaMedia(input.url, input.hintMime ?? null);
  },

  /** Status (#3397): o público vira JID aqui, não em quem publica. */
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
          ? { contacts: input.publico.numeros.map((numero) => `${numero}@c.us`) }
          : {}),
      });
      return { externalId: parseWahaMessageId(res) };
    } catch (erro) {
      const http = statusHttpDoErroWaha(erro instanceof Error ? erro.message : "");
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
    // Sem env de WAHA o comportamento atual é NOOP, não erro: a UI mostra o
    // banner de "container não está no ar".
    if (!client) return { externalId: null };

    const to = await resolveCanonicalCusChatId(client, envelope.sessionRef, envelope.to);

    // A estrutura de três caminhos é do upstream (o cartão de contato entrou
    // depois da citação).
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
        // A citação é enfeite da conversa, nunca condição de envio: quando não
        // há, o envio segue igual. Ver `OutboundEnvelope.replyToExternalId`.
        envelope.replyToExternalId ? idCompletoDaMensagem(envelope.replyToExternalId, to) : null,
      );
    }

    // O visto azul no aparelho do cliente (issue #2981): responder sem ter
    // "lido" é o que denuncia automação.
    void marcarConversaComoLida({
      organizationId: envelope.organizationId,
      sessionName: envelope.sessionRef,
      chatId: to,
    });

    return { externalId: parseWahaMessageId(res) };
  },
};
