/** A lista de exclusão da OPERAÇÃO — "não mande campanha para este número". */
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * O hash do endereço. Normaliza antes: o que entra pela tela pode vir com
 * espaço, traço e parêntese, e `+55 (48) 99999-0000` tem de casar com …
 */
export function hashDoEndereco(bruto: string): string {
  const normalizado = normalizarEndereco(bruto);
  return createHash("sha256").update(normalizado, "utf8").digest("hex");
}

/** Só dígitos, com o `+` na frente — a mesma forma de `contacts.phone_number`. */
export function normalizarEndereco(bruto: string): string {
  const digitos = (bruto ?? "").replace(/\D/g, "");
  return digitos === "" ? "" : `+${digitos}`;
}

/** Os últimos dígitos, para a tela. Nunca o número inteiro. */
export function finalDoEndereco(bruto: string): string {
  const n = normalizarEndereco(bruto);
  return n.length <= 4 ? n : n.slice(-4);
}

/** Um endereço só vira exclusão se for telefone de verdade. */
export function enderecoValido(bruto: string): boolean {
  return /^\+\d{8,15}$/.test(normalizarEndereco(bruto));
}

/** Os hashes excluídos da organização. */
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
