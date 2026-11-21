import { chatIdFromWaMessageId } from "@/lib/waha/message-id";

import { canonicalPhoneBR } from "./phone-variants";

/**
 * O telefone do chat de onde veio uma mensagem recebida, lido do id que o WAHA
 * gravou na entrada, ou `null`.
 */
export function telefoneDoChatDaMensagem(externalId: string | null | undefined): string | null {
  const chat = externalId ? chatIdFromWaMessageId(externalId) : null;
  if (!chat || !/^\d+@(c\.us|s\.whatsapp\.net)$/.test(chat)) return null;
  return canonicalPhoneBR(`+${chat.slice(0, chat.indexOf("@"))}`);
}
