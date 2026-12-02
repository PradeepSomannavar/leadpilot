
import type { SupabaseClient } from "@supabase/supabase-js";

import { desfazerOrigemDeduzida } from "@/lib/leads/origem-por-horario";
import { logger } from "@/lib/logger";

export interface ClickRefDaPaginaCasado {

  utm: Record<string, string>;
}


export async function casarClickRef(
  admin: SupabaseClient,
  organizationId: string,
  token: string,
  contactId: string,
): Promise<ClickRefDaPaginaCasado | null> {


  const { data: before, error: errorOfReservation } = await admin
    .from("meta_ads_click_refs")
    .select("contact_id, matched_at")
    .eq("organization_id", organizationId)
    .eq("token", token)
    .maybeSingle();

  if (errorOfReservation) {
    logger.warn("[meta.captura-de-clique] leitura da reserva por dedução falhou", {
      organizationId,
      detalhe: errorOfReservation.message,
    });
  }
  const reservation = before as { contact_id?: string | null; matched_at?: string | null } | null;
  const inferredTo =
    reservation && reservation.matched_at == null && reservation.contact_id && reservation.contact_id !== contactId
      ? reservation.contact_id
      : null;

  const { data, error } = await admin
    .from("meta_ads_click_refs")
    .update({ matched_at: new Date().toISOString(), contact_id: contactId })
    .eq("organization_id", organizationId)
    .eq("token", token)
    .is("matched_at", null)
    .select("utm")
    .maybeSingle();

  if (error) {
    logger.error("[meta.captura-de-clique] update de match falhou", {
      organizationId,
      codigo: error.code,
      detalhe: error.message,
    });
    return null;
  }
  if (!data) return null;

  const utm = (data as { utm: Record<string, string> | null }).utm;


  if (!utm || Object.keys(utm).length === 0) return null;
  if (inferredTo) await desfazerOrigemDeduzida(admin, organizationId, inferredTo);
  return { utm };
}
