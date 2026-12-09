/**
 * A configuração da landing page de captura — para qual WhatsApp e com qual
 * texto pré-preenchido ela redireciona, por organização.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export type LandingTable = "google_ads_landing_pages" | "meta_ads_landing_pages";

export interface LandingConfig {
  whatsappE164: string;
  messageTemplate: string;
}

/** `null` tanto para "nunca configurou" quanto para "desligou" — a landing page trata os dois igual: não redireciona. */
export async function readLandingConfig(
  admin: SupabaseClient,
  table: LandingTable,
  organizationId: string,
): Promise<LandingConfig | null> {
  const { data, error } = await admin
    .from(table)
    .select("whatsapp_e164, message_template, enabled")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    logger.error("[plataformas-de-anuncio.landing-config] leitura falhou", {
      tabela: table,
      organizationId,
      detalhe: error.message,
    });
    return null;
  }
  if (!data) return null;

  const row = data as { whatsapp_e164: string; message_template: string; enabled: boolean };
  if (!row.enabled) return null;

  return { whatsappE164: row.whatsapp_e164, messageTemplate: row.message_template };
}


export interface CaptureState extends LandingConfig {
  habilitada: boolean;
}


export async function readCaptureState(
  admin: SupabaseClient,
  table: LandingTable,
  organizationId: string,
): Promise<CaptureState | null> {
  const { data, error } = await admin
    .from(table)
    .select("whatsapp_e164, message_template, enabled")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    logger.error("[plataformas-de-anuncio.landing-config] leitura para a tela falhou", {
      tabela: table,
      organizationId,
      detalhe: error.message,
    });
    return null;
  }
  if (!data) return null;

  const row = data as { whatsapp_e164: string; message_template: string; enabled: boolean };
  return {
    whatsappE164: row.whatsapp_e164,
    messageTemplate: row.message_template,
    habilitada: row.enabled,
  };
}
