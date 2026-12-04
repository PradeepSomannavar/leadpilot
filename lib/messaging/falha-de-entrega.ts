
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export interface FalhaDeEntrega {
  message_id: string;
  conversation_id: string | null;

  contact_id: string | null;
  /**
   * O contato em forma que o sistema de fora já conhece (o telefone), porque a
   * primeira pergunta de quem recebe o aviso é "de quem era?" — e o nosso uuid …
   */
  contact: string | null;
  sent_via: string | null;

  erro: { codigo: string; titulo: string | null };
}


export type EmbedDoContato =
  | { phone_number: string | null }
  | { phone_number: string | null }[]
  | null
  | undefined;

/**
 * O telefone do embed N:1 do contato. Em tempo de execução o PostgREST devolve
 * OBJETO (a FK aponta para uma linha só), mas a tipagem gerada diz lista — ler …
 */
export function telefoneDoEmbed(embed: EmbedDoContato): string | null {
  const contact = Array.isArray(embed) ? embed[0] : embed;
  return contact?.phone_number ?? null;
}

export interface EmitirFalhaArgs {
  organizationId: string;
  falha: FalhaDeEntrega;

  source: string;
  requestId?: string;
}

/** Emite `message.failed` (entity_kind `message`) — nunca lança. */
export async function emitirFalhaDeEntrega(
  admin: SupabaseClient,
  args: EmitirFalhaArgs,
): Promise<void> {
  try {
    const { error } = await admin.rpc("emit_event", {
      p_event_type: "message.failed",
      p_entity_kind: "message",
      p_entity_id: args.falha.message_id,
      p_payload: { ...args.falha },
      p_metadata: {
        source: args.source,
        ...(args.requestId ? { request_id: args.requestId } : {}),
      },
      p_organization_id: args.organizationId,
    });
    if (error) {
      logger.warn("[falha-de-entrega] emit message.failed falhou", {
        error: error.message,
        message_id: args.falha.message_id,
        requestId: args.requestId,
      });
    }
  } catch (err) {
    logger.warn("[falha-de-entrega] emit message.failed lançou", {
      error: err instanceof Error ? err.message : String(err),
      message_id: args.falha.message_id,
      requestId: args.requestId,
    });
  }
}
