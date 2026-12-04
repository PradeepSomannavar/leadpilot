import type { SupabaseClient } from "@supabase/supabase-js";

export const INDICE_CPF = "uniq_contacts_org_cpf";
export const INDICE_EMAIL = "uniq_contacts_org_email";
export const INDICE_TELEFONE = "uniq_contacts_org_phone";

const INDICES_KNOWN = [INDICE_CPF, INDICE_EMAIL, INDICE_TELEFONE] as const;

export interface ErroDeDriver {
  code?: string;
  message?: string;
  details?: string | null;
  constraint?: string | null;
}

export function nomeDoIndiceUnico(error: ErroDeDriver): string | null {
  const clues = [error.constraint, error.message, error.details].filter(
    (v): v is string => typeof v === "string" && v.length > 0,
  );
  if (clues.length === 0) return null;
  const text = clues.join(" ");
  for (const name of INDICES_KNOWN) {
    if (text.includes(name)) return name;
  }
  return null;
}

export async function encontrarContatoPorCpfHash(
  admin: SupabaseClient,
  orgId: string,
  cpfHash: string,
): Promise<{ id: string } | null> {
  return firstRow(admin, orgId, "cpf_hash", cpfHash);
}

export async function encontrarContatoPorEmail(
  admin: SupabaseClient,
  orgId: string,
  email: string,
): Promise<{ id: string } | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  return firstRow(admin, orgId, "email_normalized", normalized);
}

async function firstRow(
  admin: SupabaseClient,
  orgId: string,
  column: "cpf_hash" | "email_normalized",
  value: string,
): Promise<{ id: string } | null> {
  const { data } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq(column, value)
    .is("is_merged_into", null)
    .limit(1);
  const row = ((data ?? []) as Array<{ id: string }>)[0];
  return row ? { id: row.id } : null;
}
