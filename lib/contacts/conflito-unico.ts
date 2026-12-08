import type { SupabaseClient } from "@supabase/supabase-js";

export const CPF_INDEX = "uniq_contacts_org_cpf";
export const EMAIL_INDEX = "uniq_contacts_org_email";
export const PHONE_INDEX = "uniq_contacts_org_phone";

const INDICES_KNOWN = [CPF_INDEX, EMAIL_INDEX, PHONE_INDEX] as const;

export interface DriverError {
  code?: string;
  message?: string;
  details?: string | null;
  constraint?: string | null;
}

export function uniqueIndexName(error: DriverError): string | null {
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

export async function findContactByCpfHash(
  admin: SupabaseClient,
  orgId: string,
  cpfHash: string,
): Promise<{ id: string } | null> {
  return firstRow(admin, orgId, "cpf_hash", cpfHash);
}

export async function findContactByEmail(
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
