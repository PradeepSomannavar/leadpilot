
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export const EVENTO_REENVIO_DESACELERADO = "message.throttled_resend_requested";


export const MAX_REENVIOS = 4;

export const TETO_DA_ESPERA_DA_FILA_MS = 10 * 60_000;


export function reenvioDesaceleradoAtende(sentVia: string | null | undefined): boolean {
  return sentVia === "user" || sentVia === "ai";
}

export interface PedidoDeReenvio {
  organizationId: string;
  messageId: string;

  queuedReason: string;

  esperaMs: number | null;
}

export async function pedirReenvioDoDesacelerado(
  db: SupabaseClient,
  request: PedidoDeReenvio,
): Promise<void> {
  try {
    const { error } = await db.rpc("emit_event", {
      p_event_type: "message.throttled_resend_requested",
      p_entity_kind: "message",
      p_entity_id: request.messageId,
      p_payload: {
        message_id: request.messageId,
        queued_reason: request.queuedReason,
        espera_ms: request.esperaMs,
      },
      p_metadata: { source: "messages-send" },
      p_organization_id: request.organizationId,
    });
    if (error) {
      logger.warn("[reenvio-desacelerado] não consegui pedir a nova tentativa", {
        message_id: request.messageId,
        detail: error.message,
      });
    }
  } catch (err) {
    logger.warn("[reenvio-desacelerado] o pedido de nova tentativa lançou", {
      message_id: request.messageId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
