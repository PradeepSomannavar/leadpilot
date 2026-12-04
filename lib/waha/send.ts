/** Thin WAHA send helper exposed for the agent runtime (S-13.08). */
import { logger } from "@/lib/logger";

import { getWahaClient } from "./client";

export interface SendWahaInput {
  sessionName: string;
  chatId: string;
  text: string;
}

export interface MarcarConversaComoLidaInput {
  organizationId: string;
  sessionName: string;
  chatId: string;
}

export interface ResolveWahaChatIdInput {
  isGroup: boolean;
  groupChatId: string | null;
  phoneNumber: string | null | undefined;
  /** `contacts.wa_identity` (migration 0027): 'phone:+E164' | 'lid:<digits>' | null. */
  waIdentity: string | null | undefined;
  waLid?: string | null | undefined;
  ultimoRecebidoChatId?: string | null | undefined;
}

export function resolveWahaChatId(input: ResolveWahaChatIdInput): string | null {
  if (input.isGroup && input.groupChatId) return input.groupChatId;
  if (input.ultimoRecebidoChatId) return input.ultimoRecebidoChatId;
  if (input.waLid) return `${input.waLid}@lid`;
  if (input.waIdentity?.startsWith("lid:")) return `${input.waIdentity.slice(4)}@lid`;
  if (input.phoneNumber) return `${input.phoneNumber.replace(/\D/g, "")}@c.us`;
  return null;
}

export async function sendWAHA(input: SendWahaInput): Promise<unknown | null> {
  const client = getWahaClient();
  if (!client) return null;
  return client.sendMessage(input.sessionName, input.chatId, input.text);
}

export async function marcarConversaComoLida(
  input: MarcarConversaComoLidaInput,
): Promise<boolean> {
  if (input.chatId.endsWith("@g.us")) return false;
  const client = getWahaClient();
  if (!client) return false;
  try {
    await client.sendSeen(input.sessionName, input.chatId);
    return true;
  } catch (error) {
    logger.warn("waha: conversa não marcada como lida (a resposta já saiu)", {
      organization_id: input.organizationId,
      detail: error instanceof Error ? error.message : "erro_desconhecido",
    });
    return false;
  }
}
