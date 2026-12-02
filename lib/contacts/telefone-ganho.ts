import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export async function emitirTelefoneGanho(
  admin: SupabaseClient,
  p: {
    organizationId: string;
    contactId: string;
    telefone: string;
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
    logger.error("[contact.phone_added] a emissão do telefone ganho falhou", {
      contact_id: p.contactId,
      origem: p.origem,
      detail: error.message,
    });
  }
}
