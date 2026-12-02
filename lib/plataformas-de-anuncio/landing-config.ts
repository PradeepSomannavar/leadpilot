/**
 * A configuração da landing page de captura — para qual WhatsApp e com qual
 * texto pré-preenchido ela redireciona, por organização.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export type TabelaDeLanding = "google_ads_landing_pages" | "meta_ads_landing_pages";

export interface ConfigDaLanding {
  whatsappE164: string;
  messageTemplate: string;
}

/** `null` tanto para "nunca configurou" quanto para "desligou" — a landing page trata os dois igual: não redireciona. */
export async function lerConfigDaLanding(
  admin: SupabaseClient,
  table: TabelaDeLanding,
  organizationId: string,
): Promise<ConfigDaLanding | null> {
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


export interface EstadoDaCaptura extends ConfigDaLanding {
  habilitada: boolean;
}


export async function lerEstadoDaCaptura(
  admin: SupabaseClient,
  table: TabelaDeLanding,
  organizationId: string,
): Promise<EstadoDaCaptura | null> {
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
