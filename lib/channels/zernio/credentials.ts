import type { SupabaseClient } from "@supabase/supabase-js";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export interface ZernioCredentials {
  accountId: string;
  apiKey: string;
  baseUrl: string;
  source: "session" | "installation" | "env";
}

export interface ZernioCredsLookup {
  organizationId: string;
  accountId: string;
}

export function zernioBaseUrl(): string {
  return process.env.ZERNIO_API_BASE_URL?.trim() || "https://zernio.com/api";
}

export async function chaveDaInstalacao(): Promise<string | null> {
  const { valor: value } = await valorDaInstalacao("ZERNIO_PLATFORM_API_KEY");
  return value?.trim() || null;
}

export function zernioCredsFromEnv(): ZernioCredentials | null {
  const accountId = process.env.ZERNIO_ACCOUNT_ID;
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!accountId || !apiKey) return null;
  return { accountId, apiKey, baseUrl: zernioBaseUrl(), source: "env" };
}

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

  if (data.zernio_credencial_da_instalacao === true) {
    const ofInstallation = await chaveDaInstalacao();
    if (!ofInstallation) return null;
    return {
      accountId: data.zernio_account_id as string,
      apiKey: ofInstallation,
      baseUrl: zernioBaseUrl(),
      source: "installation",
    };
  }

  const encrypted = data.zernio_token_encrypted;
  if (!encrypted) return null;

  const apiKey = await decryptWebhookSecret(admin, encrypted as unknown as string);
  if (!apiKey) return null;

  return {
    accountId: data.zernio_account_id as string,
    apiKey,
    baseUrl: zernioBaseUrl(),
    source: "session",
  };
}

export async function resolveZernioCreds(
  admin: SupabaseClient,
  lookup: ZernioCredsLookup,
): Promise<ZernioCredentials | null> {
  return (await zernioCredsForAccountId(admin, lookup)) ?? zernioCredsFromEnv();
}
