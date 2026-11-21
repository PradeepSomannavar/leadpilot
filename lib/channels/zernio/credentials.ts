/** Credenciais do canal intermediado — **por sessão**, com env como fallback. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export interface ZernioCredentials {
  accountId: string;
  apiKey: string;
  baseUrl: string;
  /**
   * De onde veio — aparece no log de diagnóstico, nunca no payload.
   * `installation` = a conta do provedor DA INSTALAÇÃO (conexão por um clique).
   */
  source: "session" | "installation" | "env";
}

/** A chave da busca. `organizationId` NÃO é decoração: ver o cabeçalho. */
export interface ZernioCredsLookup {
  /** Resolvido de fonte confiável (sessão, linha já escopada, token do webhook). */
  organizationId: string;
  /** `channel_sessions.zernio_account_id` — o `sessionRef` deste canal. */
  accountId: string;
}

/**
 * Base da API. Explícita e sobrescrevível: o próprio provider publica um
 * servidor local no OpenAPI, e um teste de integração precisa apontar para …
 */
export function zernioBaseUrl(): string {
  return process.env.ZERNIO_API_BASE_URL?.trim() || "https://zernio.com/api";
}

/**
 * A chave da conta do provedor DA INSTALAÇÃO — a que conecta números com um
 * clique (`lib/channels/conexao-um-clique.ts`).
 */
export async function chaveDaInstalacao(): Promise<string | null> {
  const { valor } = await valorDaInstalacao("ZERNIO_PLATFORM_API_KEY");
  return valor?.trim() || null;
}

/**
 * Credencial do ambiente. `null` quando não configurada — o chamador trata como
 * canal não conectado (noop), nunca como erro.
 */
export function zernioCredsFromEnv(): ZernioCredentials | null {
  const accountId = process.env.ZERNIO_ACCOUNT_ID;
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!accountId || !apiKey) return null;
  return { accountId, apiKey, baseUrl: zernioBaseUrl(), source: "env" };
}

/** Credencial gravada na sessão DESTA ORGANIZAÇÃO que atende esta conta. */
export async function zernioCredsForAccountId(
  admin: SupabaseClient,
  lookup: ZernioCredsLookup,
): Promise<ZernioCredentials | null> {
  const { organizationId, accountId } = lookup;
  if (!organizationId || !accountId) return null;

  // `organization_id` À MÃO (service role bypassa RLS) e `archived_at is null`
  // pelo MESMO recorte do índice único `channel_sessions_zernio_account_id_ativo_unique` …
  const base = () =>
    admin
      .from("channel_sessions")
      .select("zernio_account_id, zernio_token_encrypted, zernio_credencial_da_instalacao")
      .eq("organization_id", organizationId)
      .eq("zernio_account_id", accountId);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `zernio_creds_lookup_failed: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }

  if (!data) return null;

  // Ponteiro, não cópia (migration 9093): a sessão conectada por um clique fala
  // pela chave da instalação, resolvida agora.
  if (data.zernio_credencial_da_instalacao === true) {
    const daInstalacao = await chaveDaInstalacao();
    if (!daInstalacao) return null;
    return {
      accountId: data.zernio_account_id as string,
      apiKey: daInstalacao,
      baseUrl: zernioBaseUrl(),
      source: "installation",
    };
  }

  const cifrado = data.zernio_token_encrypted;
  if (!cifrado) return null;

  const apiKey = await decryptWebhookSecret(admin, cifrado as unknown as string);
  // Decifra que falha devolve null: a chave (GUC) pode não estar configurada
  // nesta instalação.
  if (!apiKey) return null;

  return {
    accountId: data.zernio_account_id as string,
    apiKey,
    baseUrl: zernioBaseUrl(),
    source: "session",
  };
}

/** A credencial em vigor para esta conta: **sessão primeiro, env como fallback**. */
export async function resolveZernioCreds(
  admin: SupabaseClient,
  lookup: ZernioCredsLookup,
): Promise<ZernioCredentials | null> {
  return (await zernioCredsForAccountId(admin, lookup)) ?? zernioCredsFromEnv();
}
