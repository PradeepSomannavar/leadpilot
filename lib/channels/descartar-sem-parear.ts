import type { SupabaseClient } from "@supabase/supabase-js";

import { fecharAvisoDePausaDoCanalArquivado } from "@/lib/channels/central-de-pausa";
import { resolverSaudeDaConexaoRemovida } from "@/lib/channels/health";
import { logger } from "@/lib/logger";


export type DescarteDeSessaoSemNumero =
  | "arquivada"
  | "em_execucao"
  | "preservada";

export async function descartarSessaoQueNuncaPareou(
  admin: SupabaseClient,
  session: {
    id: string;
    organization_id: string;
    status: string | null;
    phone_number: string | null;
  },
): Promise<DescarteDeSessaoSemNumero> {
  try {
    if ((session.phone_number ?? "").trim() !== "") return "preservada";

    const { data: reservation, error: errorReservation } = await admin
      .from("channel_connection_requests")
      .select("id, lease_until")
      .eq("organization_id", session.organization_id)
      .eq("channel_session_id", session.id)
      .in("state", ["processing"])
      .order("lease_until", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (errorReservation) {
      logger.warn("descarte de sessão sem número: não consegui ler a reserva", {
        channel_session_id: session.id,
        organization_id: session.organization_id,
        detail: errorReservation.message,
      });
      return "preservada";
    }
    const lease = reservation ? Date.parse(String(reservation.lease_until ?? "")) : NaN;
    if (Number.isFinite(lease) && lease > Date.now()) return "em_execucao";

    const nowLocal = new Date().toISOString();
    let archive = admin
      .from("channel_sessions")
      .update({ archived_at: nowLocal, status: "STOPPED", last_status_change_at: nowLocal })
      .eq("organization_id", session.organization_id)
      .eq("id", session.id)
      .is("archived_at", null)
      .neq("status", "WORKING");
    archive = session.phone_number === null
      ? archive.is("phone_number", null)
      : archive.eq("phone_number", session.phone_number);
    const { data: archivedItems, error } = await archive.select("id");
    if (error) {
      logger.warn("descarte de sessão sem número: arquivamento falhou", {
        channel_session_id: session.id,
        organization_id: session.organization_id,
        detail: error.message,
      });
      return "preservada";
    }

    if (!archivedItems || archivedItems.length !== 1 || archivedItems[0]?.id !== session.id) return "preservada";

    try {
      await resolverSaudeDaConexaoRemovida(admin, session);
    } catch (err) {
      logger.warn("descarte de sessão sem número: não fechei os avisos de saúde", {
        channel_session_id: session.id,
        organization_id: session.organization_id,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      await fecharAvisoDePausaDoCanalArquivado(admin, {
        id: session.id,
        organization_id: session.organization_id,
      });
    } catch (err) {
      logger.warn("descarte de sessão sem número: não fechei o aviso de pausa", {
        channel_session_id: session.id,
        organization_id: session.organization_id,
        erro: err instanceof Error ? err.message : String(err),
      });
    }

    return "arquivada";
  } catch (err) {
    logger.warn("descarte de sessão sem número: erro inesperado, sessão preservada", {
      channel_session_id: session.id,
      organization_id: session.organization_id,
      erro: err instanceof Error ? err.message : String(err),
    });
    return "preservada";
  }
}
