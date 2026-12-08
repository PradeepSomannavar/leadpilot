
import type { SupabaseClient } from "@supabase/supabase-js";

export interface GoogleConnectionState {
  qualificationStageId?: string | null;
  qualificationActionId?: string | null;
  api?: "google_ads" | "data_manager";
  temRefreshToken: boolean;
  habilitada: boolean;
  customerId: string | null;
  loginCustomerId: string | null;
  conversionActionId: string | null;
  /** Negócio ganho sem valor (0436). Ausente = `obrigatorio`. */
  modoDeValorDaVenda?: "obrigatorio" | "quando_houver" | "nunca";
  categoriaDaVenda?: string;
  enviarTelefone?: boolean;
}

export async function readGoogleConnectionState(
  admin: SupabaseClient,
  organizationId: string,
): Promise<GoogleConnectionState> {
  const { data } = await admin
    .from("ad_platform_connections")
    .select(
      "google_refresh_token_encrypted, google_customer_id, google_login_customer_id, google_conversion_action_id, enabled, google_api, google_qualification_stage_id, google_qualification_action_id, google_purchase_value_mode, google_purchase_category, google_send_hashed_phone",
    )
    .eq("organization_id", organizationId)
    .eq("platform", "google_ads")
    .maybeSingle();

  const row = data as {
    google_refresh_token_encrypted: string | null;
    google_customer_id: string | null;
    google_login_customer_id: string | null;
    google_conversion_action_id: string | null;
    enabled: boolean;
    google_qualification_stage_id: string | null;
    google_qualification_action_id: string | null;
    google_api: "google_ads" | "data_manager";
    google_purchase_value_mode?: "obrigatorio" | "quando_houver" | "nunca" | null;
    google_purchase_category?: string | null;
    google_send_hashed_phone?: boolean | null;
  } | null;

  return {
    qualificationStageId: row?.google_qualification_stage_id ?? null,
    qualificationActionId: row?.google_qualification_action_id ?? null,
    api: row?.google_api ?? "data_manager",
    temRefreshToken: Boolean(row?.google_refresh_token_encrypted),
    habilitada: row?.enabled ?? false,
    customerId: row?.google_customer_id ?? null,
    loginCustomerId: row?.google_login_customer_id ?? null,
    conversionActionId: row?.google_conversion_action_id ?? null,
    modoDeValorDaVenda: row?.google_purchase_value_mode ?? "obrigatorio",
    categoriaDaVenda: row?.google_purchase_category ?? "PURCHASE",
    enviarTelefone: row?.google_send_hashed_phone === true,
  };
}
