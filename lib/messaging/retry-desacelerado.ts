
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export const THROTTLED_RETRY_EVENT = "message.throttled_resend_requested";


export const MAX_RETRIES = 4;

export const QUEUE_WAIT_CAP_MS = 10 * 60_000;


export function throttledRetryApplies(sentVia: string | null | undefined): boolean {
  return sentVia === "user" || sentVia === "ai";
}

export interface RetryRequest {
  organizationId: string;
  messageId: string;

  queuedReason: string;

  esperaMs: number | null;
}

export async function requestThrottledRetry(
  db: SupabaseClient,
  request: RetryRequest,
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
