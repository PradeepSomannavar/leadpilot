/** CPF normalization + hashing helpers. */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export function normalizeCpf(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** Stable sha256 hex of normalized CPF for fuzzy/exact search via `cpf_hash`. */
export function hashCpf(raw: string): string {
  return createHash("sha256").update(normalizeCpf(raw)).digest("hex");
}

/** At-rest CPF encryption via pgcrypto-backed `encrypt_cpf` RPC (migration 0597). */
export async function encryptCpfSql(
  supabase: SupabaseClient,
  plaintext: string,
): Promise<Uint8Array | null> {
  const { data, error } = await supabase.rpc("encrypt_cpf", { p_plaintext: plaintext });
  if (error) {
    console.warn(
      "[contacts.cpf] encrypt_cpf RPC unavailable — contact saved WITHOUT cpf " +
        "(contacts_cpf_consistency refuses a row with cpf_hash only).",
      error.message,
    );
    return null;
  }
  if (!data) return null;
  return data as Uint8Array;
}

/** The CPF columns for an insert/patch row — BOTH or NEITHER (#2522). */
export async function camposCpfParaGravar(
  supabase: SupabaseClient,
  raw: string,
): Promise<{ cpf_hash?: string; cpf_encrypted?: Uint8Array }> {
  const enc = await encryptCpfSql(supabase, raw);
  if (!enc) return {};
  return { cpf_hash: hashCpf(raw), cpf_encrypted: enc };
}
