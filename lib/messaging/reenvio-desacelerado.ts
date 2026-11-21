/** O PEDIDO DE NOVA TENTATIVA de uma mensagem que o canal mandou DESACELERAR. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** O evento-comando, consumido por `./reenvio-desacelerado.handler.ts`. */
export const EVENTO_REENVIO_DESACELERADO = "message.throttled_resend_requested";

/** Moram aqui, e não no consumidor, porque o prazo da espera esquecida depende delas e o consumidor arrasta o envio inteiro. */
export const MAX_REENVIOS = 4;
/** A de trás não espera a da frente para sempre: passado isto desde o pedido, segue sozinha. */
export const TETO_DA_ESPERA_DA_FILA_MS = 10 * 60_000;

/** A mensagem cuja nova tentativa é DESTE reenvio — pela autoria (`sent_via`). */
export function reenvioDesaceleradoAtende(sentVia: string | null | undefined): boolean {
  return sentVia === "user" || sentVia === "ai";
}

export interface PedidoDeReenvio {
  organizationId: string;
  messageId: string;
  /** O motivo carimbado em `metadata.queued_reason` — o consumidor só age se ainda for ele. */
  queuedReason: string;
  /** A espera que o canal pediu (`Retry-After`), em ms; `null` quando não disse. */
  esperaMs: number | null;
}

export async function pedirReenvioDoDesacelerado(
  db: SupabaseClient,
  pedido: PedidoDeReenvio,
): Promise<void> {
  try {
    const { error } = await db.rpc("emit_event", {
      p_event_type: "message.throttled_resend_requested",
      p_entity_kind: "message",
      p_entity_id: pedido.messageId,
      p_payload: {
        message_id: pedido.messageId,
        queued_reason: pedido.queuedReason,
        espera_ms: pedido.esperaMs,
      },
      p_metadata: { source: "messages-send" },
      p_organization_id: pedido.organizationId,
    });
    if (error) {
      logger.warn("[reenvio-desacelerado] não consegui pedir a nova tentativa", {
        message_id: pedido.messageId,
        detail: error.message,
      });
    }
  } catch (err) {
    logger.warn("[reenvio-desacelerado] o pedido de nova tentativa lançou", {
      message_id: pedido.messageId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
