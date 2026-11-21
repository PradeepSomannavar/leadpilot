import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/**
 * `contact.phone_added` — "o contato ganhou telefone" (#2812), para os caminhos
 * que NÃO passam pelo PATCH de contatos.
 */
export async function emitirTelefoneGanho(
  admin: SupabaseClient,
  p: {
    organizationId: string;
    contactId: string;
    /** O MESMO valor que a linha acabou de receber. */
    telefone: string;
    /** Qual caminho preencheu — vai em `metadata`, para o rastro dizer de onde veio. */
    origem: string;
  },
): Promise<void> {
  const { error } = await admin.rpc("emit_event", {
    p_event_type: "contact.phone_added",
    p_entity_kind: "contact",
    p_entity_id: p.contactId,
    p_payload: { phone_number: p.telefone },
    p_metadata: { origem: p.origem },
    p_organization_id: p.organizationId,
  });
  if (error) {
    // O número JÁ está na ficha: falhar aqui não desfaz a gravação que o evento
    // descreve, e derrubar uma ingestão de webhook por causa do rastro perderia …
    logger.error("[contact.phone_added] a emissão do telefone ganho falhou", {
      contact_id: p.contactId,
      origem: p.origem,
      detail: error.message,
    });
  }
}
