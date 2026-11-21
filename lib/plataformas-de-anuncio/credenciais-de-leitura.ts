/** A credencial de LEITURA da organização — lida e decifrada. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import type { CredencialDeLeitura, PlataformaDeAnuncio } from "./types";

/** Três ausências, três significados, e nenhum deles é "não configurado". */
export type MotivoSemLeitura = "sem_conexao" | "cifra_indisponivel";

export type LeituraDeCredencialDeLeitura =
  | { ok: true; credencial: CredencialDeLeitura }
  | { ok: false; motivo: MotivoSemLeitura };

export async function lerCredencialDeLeitura(
  admin: SupabaseClient,
  organizationId: string,
  plataforma: PlataformaDeAnuncio,
): Promise<LeituraDeCredencialDeLeitura> {
  const { data, error } = await admin
    .from("ad_insights_connections")
    .select("access_token_encrypted, default_account_id")
    .eq("organization_id", organizationId)
    .eq("platform", plataforma)
    .maybeSingle();

  // O erro NÃO é descartado — foi exatamente o descarte que a #236 mediu.
  if (error) {
    logger.error("[ads.credencial-de-leitura] leitura falhou", {
      organizationId,
      plataforma,
      error: error.message,
    });
    return { ok: false, motivo: "sem_conexao" };
  }
  if (!data) return { ok: false, motivo: "sem_conexao" };

  const linha = data as {
    access_token_encrypted: string | null;
    default_account_id: string | null;
  };

  // A coluna é NOT NULL no schema, então isto não deveria acontecer.
  if (!linha.access_token_encrypted) return { ok: false, motivo: "sem_conexao" };

  const token = await decryptWebhookSecret(admin, linha.access_token_encrypted);
  // Decifrar falha quando a GUC da chave mestra não está no ambiente.
  if (!token) return { ok: false, motivo: "cifra_indisponivel" };

  return {
    ok: true,
    credencial: { accessToken: token, contaPadrao: linha.default_account_id },
  };
}

/** Existe conexão? — sem decifrar nada. */
export async function existeConexaoDeLeitura(
  admin: SupabaseClient,
  organizationId: string,
  plataforma: PlataformaDeAnuncio,
): Promise<{ conectada: boolean; contaPadrao: string | null }> {
  const { data, error } = await admin
    .from("ad_insights_connections")
    .select("default_account_id")
    .eq("organization_id", organizationId)
    .eq("platform", plataforma)
    .maybeSingle();

  if (error) {
    logger.error("[ads.credencial-de-leitura] checagem falhou", {
      organizationId,
      plataforma,
      error: error.message,
    });
    return { conectada: false, contaPadrao: null };
  }

  const linha = data as { default_account_id: string | null } | null;
  return { conectada: Boolean(linha), contaPadrao: linha?.default_account_id ?? null };
}
