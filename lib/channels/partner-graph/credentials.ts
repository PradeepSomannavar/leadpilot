import type { SupabaseClient } from "@supabase/supabase-js";

import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";

export function graphPartnerChannelEnabled(
  value: string | undefined = process.env.DATAFY_ENABLED,
): boolean {
  return (value ?? "").trim().toLowerCase() === "true";
}

export const GRAPH_PARTNER_LABEL = "Datafy";

export interface GraphPartnerCredentials {
  channelSessionId: string;
  phoneNumberId: string;
  wabaId: string;
  token: string;
}

export function graphPartnerRootUrl(): string {
  return (process.env.DATAFY_API_BASE_URL?.trim() || "https://cloud.datafyapi.com.br").replace(
    /\/+$/,
    "",
  );
}

export function graphPartnerGraphBase(): string {
  return `${graphPartnerRootUrl()}/v1`;
}

export async function resolveGraphPartnerCreds(
  admin: SupabaseClient,
  lookup: { organizationId: string; phoneNumberId: string },
): Promise<GraphPartnerCredentials | null> {
  const { organizationId, phoneNumberId } = lookup;
  if (!organizationId || !phoneNumberId) return null;

  const base = () =>
    admin
      .from("channel_sessions")
      .select("id, datafy_phone_number_id, datafy_waba_id, datafy_token_encrypted")
      .eq("organization_id", organizationId)
      .eq("datafy_phone_number_id", phoneNumberId);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `graph_partner_creds_lookup_failed: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }

  const encrypted = (data as { datafy_token_encrypted?: unknown } | null)?.datafy_token_encrypted;
  if (!data || !encrypted) return null;

  const token = await decryptWebhookSecret(admin, encrypted as string);
  if (!token) return null;

  const row = data as { id: string; datafy_phone_number_id: string; datafy_waba_id?: string | null };
  return {
    channelSessionId: row.id,
    phoneNumberId: row.datafy_phone_number_id,
    wabaId: row.datafy_waba_id ?? "",
    token,
  };
}
