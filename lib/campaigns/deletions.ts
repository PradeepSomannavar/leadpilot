
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";


export function addressHash(raw: string): string {
  const normalized = normalizeAddress(raw);
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}


export function normalizeAddress(raw: string): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits === "" ? "" : `+${digits}`;
}


export function addressSuffix(raw: string): string {
  const n = normalizeAddress(raw);
  return n.length <= 4 ? n : n.slice(-4);
}


export function validAddress(raw: string): boolean {
  return /^\+\d{8,15}$/.test(normalizeAddress(raw));
}


export async function excludedHashes(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("campaign_suppressions")
    .select("recipient_address_hash")
    .eq("organization_id", organizationId);
  if (error) throw new Error(`exclusions: read — ${error.message}`);
  return new Set(
    (data ?? []).map((l) => (l as { recipient_address_hash: string }).recipient_address_hash),
  );
}
