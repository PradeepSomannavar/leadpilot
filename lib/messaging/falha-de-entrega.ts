/** A falha de ENTREGA deixa de ser muda (#1614). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O que o integrador precisa ler sem fazer segunda consulta. */
export interface FalhaDeEntrega {
  message_id: string;
  conversation_id: string | null;
  /** `messages.contact_id` — é dele que o motor hidrata `contact.*` nas condições. */
  contact_id: string | null;
  /**
   * O contato em forma que o sistema de fora já conhece (o telefone), porque a
   * primeira pergunta de quem recebe o aviso é "de quem era?" — e o nosso uuid …
   */
  contact: string | null;
  sent_via: string | null;
  /** `codigo` é o que se compara; `titulo` é o que se LÊ. */
  erro: { codigo: string; titulo: string | null };
}

/** O embed `contacts:contact_id(phone_number)` como pode chegar. */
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
  const contato = Array.isArray(embed) ? embed[0] : embed;
  return contato?.phone_number ?? null;
}

export interface EmitirFalhaArgs {
  organizationId: string;
  falha: FalhaDeEntrega;
  /** De onde veio a falha — fica no `metadata` e é o que distingue os dois caminhos. */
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
