/** A credencial de LEITURA da organização — lida e decifrada. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import type { ReadCredential, AdPlatform } from "./types";


export type NoReadAccessReason = "sem_conexao" | "cifra_indisponivel";

export type ReadCredentialResult =
  | { ok: true; credencial: ReadCredential }
  | { ok: false; motivo: NoReadAccessReason };

export async function readReadCredential(
  admin: SupabaseClient,
  organizationId: string,
  platform: AdPlatform,
): Promise<ReadCredentialResult> {
  const { data, error } = await admin
    .from("ad_insights_connections")
    .select("access_token_encrypted, default_account_id")
    .eq("organization_id", organizationId)
    .eq("platform", platform)
    .maybeSingle();


  if (error) {
    logger.error("[ads.credencial-de-leitura] leitura falhou", {
      organizationId,
      plataforma: platform,
      error: error.message,
    });
    return { ok: false, motivo: "sem_conexao" };
  }
  if (!data) return { ok: false, motivo: "sem_conexao" };

  const row = data as {
    access_token_encrypted: string | null;
    default_account_id: string | null;
  };


  if (!row.access_token_encrypted) return { ok: false, motivo: "sem_conexao" };

  const token = await decryptWebhookSecret(admin, row.access_token_encrypted);
  // Decifrar falha quando a GUC da chave mestra não está no ambiente.
  if (!token) return { ok: false, motivo: "cifra_indisponivel" };

  return {
    ok: true,
    credencial: { accessToken: token, contaPadrao: row.default_account_id },
  };
}

/** Existe conexão? — sem decifrar nada. */
export async function hasReadConnection(
  admin: SupabaseClient,
  organizationId: string,
  platform: AdPlatform,
): Promise<{ conectada: boolean; contaPadrao: string | null }> {
  const { data, error } = await admin
    .from("ad_insights_connections")
    .select("default_account_id")
    .eq("organization_id", organizationId)
    .eq("platform", platform)
    .maybeSingle();

  if (error) {
    logger.error("[ads.credencial-de-leitura] checagem falhou", {
      organizationId,
      plataforma: platform,
      error: error.message,
    });
    return { conectada: false, contaPadrao: null };
  }

  const row = data as { default_account_id: string | null } | null;
  return { conectada: Boolean(row), contaPadrao: row?.default_account_id ?? null };
}
