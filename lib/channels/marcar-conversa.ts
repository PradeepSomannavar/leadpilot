import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O CARIMBO DA CONVERSA, E O QUE FAZER QUANDO ELE FALHA — um lugar só. */
export async function marcarConversaComMensagem(
  admin: SupabaseClient,
  args: {
    organizationId: string;
    conversationId: string;
    direction: "inbound" | "outbound";
    preview: string;
    at: string;
    /** Nome do canal, só para o log da segunda linha de defesa. */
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

  const { error: erroAviso } = await admin.rpc("emit_event" as never, {
    p_event_type: "whatsapp.conversation_mark_failed",
    p_entity_kind: "conversation",
    p_entity_id: args.conversationId,
    // A prévia NÃO entra no payload: ela é o texto da mensagem do cliente, e
    // isto é registro operacional, não cópia de conteúdo.
    p_payload: { direction: args.direction, canal: args.canal, erro: error.message },
    p_metadata: { severity: "warn" },
    p_organization_id: args.organizationId,
  } as never);

  if (erroAviso) {
    // Segunda linha de defesa: o próprio canal de aviso caiu. Aqui o log do
    // processo é o que sobra — é para ESTE caso que ele existe, não como rotina.
    logger.error("[canais] o carimbo falhou E o aviso também", {
      canal: args.canal,
      conversa: args.conversationId,
      erro: error.message,
      aviso: erroAviso.message,
    });
  }
}
