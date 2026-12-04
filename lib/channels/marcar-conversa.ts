import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export async function markConversationWithMessage(
  admin: SupabaseClient,
  args: {
    organizationId: string;
    conversationId: string;
    direction: "inbound" | "outbound";
    preview: string;
    at: string;
    canal: string;
  },
): Promise<void> {
  const { error } = await admin.rpc("fn_mark_conversation_message" as never, {
    p_conv: args.conversationId,
    p_direction: args.direction,
    p_preview: args.preview,
    p_at: args.at,
  } as never);
  if (!error) return;

  const { error: errorNotice } = await admin.rpc("emit_event" as never, {
    p_event_type: "whatsapp.conversation_mark_failed",
    p_entity_kind: "conversation",
    p_entity_id: args.conversationId,
    p_payload: { direction: args.direction, canal: args.canal, erro: error.message },
    p_metadata: { severity: "warn" },
    p_organization_id: args.organizationId,
  } as never);

  if (errorNotice) {
    logger.error("[canais] o carimbo falhou E o aviso também", {
      canal: args.canal,
      conversa: args.conversationId,
      erro: error.message,
      aviso: errorNotice.message,
    });
  }
}
