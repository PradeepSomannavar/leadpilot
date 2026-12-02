import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import type { GatilhoDeAutomacao } from "@/lib/schemas/webhooks";

export const EVENTO_LIGACAO_PERDIDA = "voice_call.missed" satisfies GatilhoDeAutomacao;

export interface ChamadaPerdida {
  organizationId: string;
  callId: string;
  contactId: string | null;
  peerPhone: string | null;
  endReason: string;
}

export async function publicarLigacaoPerdida(
  admin: SupabaseClient,
  call: ChamadaPerdida,
): Promise<boolean> {
  try {
    const { error } = await admin.from("event_log").insert({
      organization_id: call.organizationId,
      event_type: EVENTO_LIGACAO_PERDIDA,
      entity_kind: "contact",
      entity_id: call.contactId,
      payload: {
        contact_id: call.contactId,
        call_id: call.callId,
        peer_phone: call.peerPhone,
        end_reason: call.endReason,
      },
    });
    if (error) {
      logger.warn("[voip.ligacao-perdida] ligação encerrada, mas o evento não foi publicado", {
        organization_id: call.organizationId,
        call_id: call.callId,
        error: error.message,
      });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn("[voip.ligacao-perdida] falha inesperada ao publicar o evento", {
      organization_id: call.organizationId,
      call_id: call.callId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
