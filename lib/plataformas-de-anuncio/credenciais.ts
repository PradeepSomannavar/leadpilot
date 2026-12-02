/** A credencial de conversões da organização — lida e decifrada. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { lerIdentidadeDaMeta } from "./meta/identidade";
import type { CredencialDeConversao, PlataformaDeAnuncio } from "./types";

/**
 * Por que cada ausência tem um nome próprio: elas pedem coisas diferentes de
 * quem lê a tela. "Nunca conectou" é um convite a conectar;
 */
export type MotivoSemCredencial =
  | "leitura_indisponivel"
  | "sem_conexao"
  | "conexao_desabilitada"
  | "credencial_incompleta"
  | "cifra_indisponivel";

export type LeituraDeCredencial =
  { ok: true; credencial: CredencialDeConversao } | { ok: false; motivo: MotivoSemCredencial };

export async function lerCredencial(
  admin: SupabaseClient,
  organizationId: string,
  platform: PlataformaDeAnuncio,
  /**
   * A compra usa `google_conversion_action_id`; um envio de ETAPA leva a ação
   * da própria regra (0436) e não precisa dela.
   */
  options: { exigirAcaoDeVenda?: boolean } = {},
): Promise<LeituraDeCredencial> {
  const requireActionOfSale = options.exigirAcaoDeVenda ?? true;
  const { data, error } = await admin
    .from("ad_platform_connections")
    .select(
      "dataset_id, access_token_encrypted, test_event_code, enabled, google_refresh_token_encrypted, google_customer_id, google_login_customer_id, google_conversion_action_id, google_api, google_purchase_value_mode, google_send_hashed_phone",
    )
    .eq("organization_id", organizationId)
    .eq("platform", platform)
    .maybeSingle();

  // O erro NÃO é descartado — foi exatamente o descarte que a #236 mediu.
  if (error) {
    logger.error("[conversoes.credencial] leitura falhou", {
      organizationId,
      plataforma: platform,
      error: error.message,
    });
    return { ok: false, motivo: "leitura_indisponivel" };
  }
  if (!data) return { ok: false, motivo: "sem_conexao" };

  const row = data as {
    dataset_id: string | null;
    access_token_encrypted: string | null;
    test_event_code: string | null;
    enabled: boolean;
    google_refresh_token_encrypted: string | null;
    google_customer_id: string | null;
    google_login_customer_id: string | null;
    google_conversion_action_id: string | null;
    google_api: "google_ads" | "data_manager";
    google_purchase_value_mode?: "obrigatorio" | "quando_houver" | "nunca" | null;
    google_send_hashed_phone?: boolean | null;
  };

  if (!row.enabled) return { ok: false, motivo: "conexao_desabilitada" };

  // O que conta como "completo" varia por plataforma: a Meta guarda token
  // direto em `dataset_id`/`access_token_encrypted`;
  if (platform === "google_ads") {
    if (
      !row.google_refresh_token_encrypted ||
      !row.google_customer_id ||
      (requireActionOfSale && !row.google_conversion_action_id)
    ) {
      return { ok: false, motivo: "credencial_incompleta" };
    }
    const refreshToken = await decryptWebhookSecret(admin, row.google_refresh_token_encrypted);
    if (!refreshToken) return { ok: false, motivo: "cifra_indisponivel" };

    return {
      ok: true,
      credencial: {
        datasetId: row.google_customer_id,
        // Vazio de propósito: o access token do Google expira em ~1h e é
        // derivado a cada envio pelo PRÓPRIO transporte, a partir do refresh …
        accessToken: "",
        testEventCode: row.test_event_code,
        google: {
          api: row.google_api ?? "google_ads",
          refreshToken,
          customerId: row.google_customer_id,
          loginCustomerId: row.google_login_customer_id,
          conversionActionId: row.google_conversion_action_id ?? "",
          modoDeValorDaVenda: row.google_purchase_value_mode ?? "obrigatorio",
          enviarTelefone: row.google_send_hashed_phone === true,
        },
      },
    };
  }

  if (!row.dataset_id || !row.access_token_encrypted) {
    return { ok: false, motivo: "credencial_incompleta" };
  }

  const token = await decryptWebhookSecret(admin, row.access_token_encrypted);
  // Decifrar falha quando a GUC da chave mestra não está no ambiente.
  if (!token) return { ok: false, motivo: "cifra_indisponivel" };

  return {
    ok: true,
    credencial: {
      datasetId: row.dataset_id,
      accessToken: token,
      testEventCode: row.test_event_code,
      // Página / WABA da organização (#2098) — só aqui, no ramo Meta, porque é
      // a única plataforma que cobra essa identidade em `user_data`.
      meta: await lerIdentidadeDaMeta(admin, organizationId),
    },
  };
}
