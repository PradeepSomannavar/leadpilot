/**
 * O EVENTO DA LIGAÇÃO PERDIDA (#4365) — a ponte entre o worker de voz e o
 * `event_log`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import type { GatilhoDeAutomacao } from "@/lib/schemas/webhooks";

/**
 * O tipo no `event_log`, na regra e no rótulo da tela. O `satisfies` amarra o
 * produtor ao catálogo:
 */
export const EVENTO_LIGACAO_PERDIDA = "voice_call.missed" satisfies GatilhoDeAutomacao;

export interface ChamadaPerdida {
  organizationId: string;
  /** `voice_calls.id` — o que o webhook usa para achar a chamada. */
  callId: string;
  /** Contato resolvido pelo número de quem liga. `null` = número desconhecido. */
  contactId: string | null;
  /** O número de quem ligou, como o Asterisk entregou. */
  peerPhone: string | null;
  /** `voice_calls.end_reason` do fechamento (hoje sempre `timeout`). */
  endReason: string;
}

/** Publica `voice_call.missed`. Devolve `true` quando a linha foi gravada. */
export async function publicarLigacaoPerdida(
  admin: SupabaseClient,
  chamada: ChamadaPerdida,
): Promise<boolean> {
  try {
    const { error } = await admin.from("event_log").insert({
      organization_id: chamada.organizationId,
      event_type: EVENTO_LIGACAO_PERDIDA,
      entity_kind: "contact",
      entity_id: chamada.contactId,
      payload: {
        contact_id: chamada.contactId,
        call_id: chamada.callId,
        peer_phone: chamada.peerPhone,
        end_reason: chamada.endReason,
      },
    });
    if (error) {
      logger.warn("[voip.ligacao-perdida] ligação encerrada, mas o evento não foi publicado", {
        organization_id: chamada.organizationId,
        call_id: chamada.callId,
        error: error.message,
      });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn("[voip.ligacao-perdida] falha inesperada ao publicar o evento", {
      organization_id: chamada.organizationId,
      call_id: chamada.callId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
