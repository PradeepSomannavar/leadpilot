import type { SupabaseClient } from "@supabase/supabase-js";

import { ensureConversation, isSessionReadyToSend } from "@/lib/automation/start-conversation";
import { errorMessage } from "@/lib/customer-service/erro-de-canal";
import { logger } from "@/lib/logger";

export type ContactCreationPort = "manual" | "importacao_csv" | "prospeccao";

const OPENS_CONVERSATION: Readonly<Record<ContactCreationPort, boolean>> = {
  manual: true,
  importacao_csv: false,
  prospeccao: false,
};

export function opensConversationOnCreate(entry: ContactCreationPort): boolean {
  return OPENS_CONVERSATION[entry];
}

export interface NewlyCreatedContact {
  porta: ContactCreationPort;
  organizationId: string;
  contactId: string;
  phoneNumber: string | null;
  requestId?: string;
}

export type ConversationOutcome =
  | { aberta: true; conversationId: string }
  | { aberta: false; motivo: "porta_nao_abre" | "sem_telefone" | "sem_sessao" | "falhou" };

export async function openNewContactConversation(
  supabase: SupabaseClient,
  contact: NewlyCreatedContact,
): Promise<ConversationOutcome> {
  if (!opensConversationOnCreate(contact.porta)) return { aberta: false, motivo: "porta_nao_abre" };
  if (!contact.phoneNumber) return { aberta: false, motivo: "sem_telefone" };

  try {
    const sessionId = await isSessionReadyToSend(supabase, contact.organizationId, {
      preferirTelefone: true,
    });
    if (!sessionId) return { aberta: false, motivo: "sem_sessao" };
    const conversationId = await ensureConversation(
      supabase,
      contact.organizationId,
      contact.contactId,
      sessionId,
    );
    return { aberta: true, conversationId };
  } catch (error) {
    logger.warn("contato criado: a conversa não abriu (o contato já está gravado)", {
      porta: contact.porta,
      organization_id: contact.organizationId,
      contact_id: contact.contactId,
      request_id: contact.requestId,
      detail: errorMessage(error),
    });
    return { aberta: false, motivo: "falhou" };
  }
}
