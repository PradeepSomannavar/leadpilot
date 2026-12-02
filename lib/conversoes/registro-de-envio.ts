import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import type { NomeDoEvento, PlataformaDeAnuncio } from "@/lib/plataformas-de-anuncio/types";

export type StatusDeEnvio = "sent" | "skipped" | "error";

export interface RegistroDeEnvio {
  organizationId: string;
  leadId: string;
  plataforma: PlataformaDeAnuncio;
  evento: NomeDoEvento;
  status: StatusDeEnvio;
  motivo: string | null;
  eventoId: string | null;
  valorCentavos?: number | null;
  moeda?: string | null;
  detalhe?: string | null;
  protocolo?: string | null;
  solicitadoEm?: string | null;
  ocorridoEm?: string;
  googleActionId?: string;
  metaEventName?: string;
}

export async function lerRegistro(
  admin: SupabaseClient,
  organizationId: string,
  leadId: string,
  event: NomeDoEvento,
) {
  const { data, error } = await admin
    .from("ad_conversion_dispatches")
    .select(
      "status, platform, value_cents, currency, remote_request_id, remote_requested_at, event_occurred_at, google_action_id, meta_event_name",
    )
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId)
    .eq("event_name", event)
    .maybeSingle();
  if (error) throw new Error("Couldn't look up the conversion record.");
  return data as {
    status: string;
    platform: string;
    value_cents: number | null;
    currency: string | null;
    remote_request_id?: string | null;
    remote_requested_at?: string | null;
    event_occurred_at?: string | null;
    google_action_id?: string | null;
    meta_event_name?: string | null;
  } | null;
}

export async function jaFoiEnviada(
  admin: SupabaseClient,
  organizationId: string,
  leadId: string,
  eventLocal: NomeDoEvento,
): Promise<boolean> {
  return (await lerRegistro(admin, organizationId, leadId, eventLocal))?.status === "sent";
}

export async function registraEnvio(
  admin: SupabaseClient,
  record: RegistroDeEnvio,
): Promise<void> {
  const { error } = await admin.from("ad_conversion_dispatches").upsert(
    {
      organization_id: record.organizationId,
      lead_id: record.leadId,
      platform: record.plataforma,
      event_name: record.evento,
      status: record.status,
      reason: record.motivo,
      event_id: record.eventoId,
      value_cents: record.valorCentavos ?? null,
      currency: record.moeda ?? null,
      detail: record.detalhe ?? null,
      ...(record.protocolo !== undefined ? { remote_request_id: record.protocolo } : {}),
      ...(record.solicitadoEm !== undefined
        ? { remote_requested_at: record.solicitadoEm }
        : {}),
      ...(record.ocorridoEm ? { event_occurred_at: record.ocorridoEm } : {}),
      ...(record.googleActionId ? { google_action_id: record.googleActionId } : {}),
      ...(record.metaEventName ? { meta_event_name: record.metaEventName } : {}),
      attempted_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,lead_id,event_name" },
  );

  if (error) {
    logger.error("[conversoes.registro] falha ao gravar livro-razão", {
      organizationId: record.organizationId,
      leadId: record.leadId,
      status: record.status,
      error: error.message,
    });
    throw new Error("Couldn't persist the conversion result.");
  }
}
