/** Thin WAHA send helper exposed for the agent runtime (S-13.08). */
import { logger } from "@/lib/logger";

import { getWahaClient } from "./client";

export interface SendWahaInput {
  sessionName: string;
  chatId: string;
  text: string;
}

/** O que o visto azul precisa saber: por qual número falar e com quem. */
export interface MarcarConversaComoLidaInput {
  /**
   * Só para o LOG. `sessionName` e `chatId` NÃO entram nele: os dois carregam
   * telefone numa instalação real, e o cabeçalho de `lib/logger.ts` proíbe …
   */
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
  /** `contacts.wa_lid` (migration 0122): só os dígitos do Linked ID, ou null. */
  waLid?: string | null | undefined;
  /**
   * Chat da última mensagem RECEBIDA na conversa, só quando a ficha tem telefone
   * extra (`lib/waha/ultima-recebida.ts`). Vence o `wa_lid`:
   */
  ultimoRecebidoChatId?: string | null | undefined;
}

/** O endereço WAHA de uma conversa 1:1 ou de grupo. */
export function resolveWahaChatId(input: ResolveWahaChatIdInput): string | null {
  if (input.isGroup && input.groupChatId) return input.groupChatId;
  // Ficha com telefone extra: a resposta volta pelo número que a pessoa escreveu
  // (o `wa_lid` é do principal, e responder por ele mandaria ao número errado).
  if (input.ultimoRecebidoChatId) return input.ultimoRecebidoChatId;
  // `wa_lid` primeiro; `wa_identity` só como retaguarda para chamador que ainda
  // não lê a coluna nova (e que, por definição, é de contato sem telefone).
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

/** O visto azul depois de responder (issue #2981). */
export async function marcarConversaComoLida(
  input: MarcarConversaComoLidaInput,
): Promise<boolean> {
  // Grupo não leva visto: sem `messageIds`, o WAHA marcaria como lidas até 100
  // mensagens de OUTRAS pessoas, e o recibo aparece para todos os participantes. …
  if (input.chatId.endsWith("@g.us")) return false;
  const client = getWahaClient();
  if (!client) return false;
  try {
    await client.sendSeen(input.sessionName, input.chatId);
    return true;
  } catch (erro) {
    logger.warn("waha: conversa não marcada como lida (a resposta já saiu)", {
      organization_id: input.organizationId,
      detail: erro instanceof Error ? erro.message : "erro_desconhecido",
    });
    return false;
  }
}
