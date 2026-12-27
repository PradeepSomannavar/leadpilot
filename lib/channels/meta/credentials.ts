import type { SupabaseClient } from "@supabase/supabase-js";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { graphVersion } from "@/lib/graph-version";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

import { graphBaseUrl } from "./graph-base";

export interface MetaCredentials {
  phoneNumberId: string;
  token: string;
  graphVersion: string;
  source: "session" | "env";
}

export interface MetaCredsLookup {
  organizationId: string;
  phoneNumberId: string;
}

export function metaGraphBase(): string {
  return graphBaseUrl();
}

export function metaCredsFromEnv(): MetaCredentials | null {
  const phoneNumberId = process.env.META_PHONE_NUMBER_ID;
  const token = process.env.META_SYSTEM_USER_TOKEN;
  if (!phoneNumberId || !token) return null;
  return { phoneNumberId, token, graphVersion: graphVersion(), source: "env" };
}

export async function metaCredsForPhoneNumberId(
  admin: SupabaseClient,
  lookup: MetaCredsLookup,
): Promise<MetaCredentials | null> {
  const { organizationId, phoneNumberId } = lookup;
  if (!organizationId || !phoneNumberId) return null;

  // `organization_id` À MÃO: este client é de service role e bypassa RLS.
  const base = () =>
    admin
      .from("channel_sessions")
      .select("meta_phone_number_id, meta_token_encrypted")
      .eq("organization_id", organizationId)
      .eq("meta_phone_number_id", phoneNumberId);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `meta_creds_lookup_failed: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }

  const encrypted = data?.meta_token_encrypted;
  if (!data || !encrypted) return null;

  const token = await decryptWebhookSecret(admin, encrypted as unknown as string);
  if (!token) return null;

  return {
    phoneNumberId: data.meta_phone_number_id as string,
    token,
    graphVersion: graphVersion(),
    source: "session",
  };
}

export async function resolveMetaCreds(
  admin: SupabaseClient,
  lookup: MetaCredsLookup,
): Promise<MetaCredentials | null> {
  const ofSession = await metaCredsForPhoneNumberId(admin, lookup);
  if (ofSession) return ofSession;
  const env = metaCredsFromEnv();
  return env && (!lookup.phoneNumberId || env.phoneNumberId === lookup.phoneNumberId) ? env : null;
}
