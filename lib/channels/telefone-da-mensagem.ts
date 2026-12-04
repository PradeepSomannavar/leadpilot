import { chatIdFromWaMessageId } from "@/lib/waha/message-id";

import { canonicalPhoneBR } from "./phone-variants";

export function telefoneDoChatDaMensagem(externalId: string | null | undefined): string | null {
  const chat = externalId ? chatIdFromWaMessageId(externalId) : null;
  if (!chat || !/^\d+@(c\.us|s\.whatsapp\.net)$/.test(chat)) return null;
  return canonicalPhoneBR(`+${chat.slice(0, chat.indexOf("@"))}`);
}
