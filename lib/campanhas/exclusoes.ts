
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";


export function hashDoEndereco(raw: string): string {
  const normalized = normalizarEndereco(raw);
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}


export function normalizarEndereco(raw: string): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits === "" ? "" : `+${digits}`;
}


export function finalDoEndereco(raw: string): string {
  const n = normalizarEndereco(raw);
  return n.length <= 4 ? n : n.slice(-4);
}


export function enderecoValido(raw: string): boolean {
  return /^\+\d{8,15}$/.test(normalizarEndereco(raw));
}


export async function hashesExcluidos(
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
