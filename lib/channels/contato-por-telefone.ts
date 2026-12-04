import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhoneBR, phoneLookupVariants } from "./phone-variants";

export interface ContatoCandidato {
  id: string;
  phone_number: string | null;
}

export function escolherContatoCanonico<T extends ContatoCandidato>(
  candidates: readonly T[],
  rawPhone: string,
): T | null {
  if (candidates.length === 0) return null;
  const canonical = canonicalPhoneBR(rawPhone);
  const exact = candidates.filter((c) => c.phone_number === canonical);
  const pool = exact.length > 0 ? exact : candidates;
  return [...pool].sort((a, b) => a.id.localeCompare(b.id))[0]!;
}

async function contactOwnerOfExtra(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<{ contactId: string; numero: string } | null> {
  const number = canonicalPhoneBR(rawPhone);
  if (!number) return null;
  const { data: extra } = await admin
    .from("contact_phones")
    .select("contact_id")
    .eq("organization_id", orgId)
    .eq("phone_number", number)
    .maybeSingle();
  const contactId = (extra as { contact_id: string } | null)?.contact_id;
  if (!contactId) return null;
  const { data: live } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("id", contactId)
    .is("is_merged_into", null)
    .maybeSingle();
  if (!live) return null;
  return { contactId, numero: number };
}

export async function contatosDonosDosExtras(
  admin: SupabaseClient,
  orgId: string,
  numbers: readonly string[],
): Promise<Map<string, string>> {
  const canonicalItems = [...new Set(numbers.map((n) => canonicalPhoneBR(n)).filter((n) => n !== ""))];
  const matches = new Map<string, string>();
  if (canonicalItems.length === 0) return matches;
  const { data: extras, error } = await admin
    .from("contact_phones")
    .select("phone_number, contact_id")
    .eq("organization_id", orgId)
    .in("phone_number", canonicalItems);
  if (error) throw new Error(error.message);
  const rows = extras ?? [];
  if (rows.length === 0) return matches;
  const owners = [...new Set(rows.map((r) => r.contact_id))];
  const { data: liveItems, error: errorLiveItems } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .in("id", owners)
    .is("is_merged_into", null);
  if (errorLiveItems) throw new Error(errorLiveItems.message);
  const idsLiveItems = new Set((liveItems ?? []).map((r) => r.id));
  for (const r of rows) {
    if (idsLiveItems.has(r.contact_id)) matches.set(r.phone_number, r.contact_id);
  }
  return matches;
}

async function searchByExtra(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
  columns: string,
): Promise<Record<string, unknown> | null> {
  const owner = await contactOwnerOfExtra(admin, orgId, rawPhone);
  if (!owner) return null;
  const { data } = await admin
    .from("contacts")
    .select(columns)
    .eq("organization_id", orgId)
    .eq("id", owner.contactId)
    .is("is_merged_into", null)
    .maybeSingle();
  if (!data) return null;
  return {
    ...(data as unknown as Record<string, unknown>),
    phone_number: owner.numero,
    achado_pelo_extra: true,
  };
}

async function searchByVariants(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
  columnsLocal: string,
): Promise<Record<string, unknown> | null> {
  const variants = phoneLookupVariants(rawPhone);
  if (variants.length === 0) return null;
  const { data } = await admin
    .from("contacts")
    .select(columnsLocal)
    .eq("organization_id", orgId)
    .in("phone_number", variants)
    .is("is_merged_into", null)
    .limit(4);
  const rowsLocal = (data ?? []) as unknown as ContatoCandidato[];
  const primary = (escolherContatoCanonico(rowsLocal, rawPhone) as Record<string, unknown> | null) ?? null;
  if (primary) return primary;
  return searchByExtra(admin, orgId, rawPhone, columnsLocal);
}

export async function encontrarContatoPorTelefone(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<{ id: string; phone_number: string; achado_pelo_extra?: boolean } | null> {
  const rowLocal = await searchByVariants(admin, orgId, rawPhone, "id, phone_number");
  return (rowLocal as { id: string; phone_number: string; achado_pelo_extra?: boolean } | null) ?? null;
}

export async function encontrarContatoPorTelefoneComBloqueio(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<{
  id: string;
  phone_number: string | null;
  is_blocked: boolean | null;
  is_personal: boolean | null;
  achado_pelo_extra?: boolean;
} | null> {
  const rowLocal2 = await searchByVariants(admin, orgId, rawPhone, "id, phone_number, is_blocked, is_personal");
  return (
    (rowLocal2 as {
      id: string;
      phone_number: string | null;
      is_blocked: boolean | null;
      is_personal: boolean | null;
    } | null) ?? null
  );
}

export async function encontrarContatoPorTelefoneComAnonimizacao(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<{
  id: string;
  phone_number: string | null;
  is_anonymized: boolean | null;
  achado_pelo_extra?: boolean;
} | null> {
  const rowLocal3 = await searchByVariants(
    admin,
    orgId,
    rawPhone,
    "id, phone_number, is_anonymized",
  );
  return (
    (rowLocal3 as {
      id: string;
      phone_number: string | null;
      is_anonymized: boolean | null;
      achado_pelo_extra?: boolean;
    } | null) ?? null
  );
}

export async function encontrarContatoPorTelefoneComNome(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<{ id: string; phone_number: string | null; name: string | null; achado_pelo_extra?: boolean } | null> {
  const rowLocal4 = await searchByVariants(admin, orgId, rawPhone, "id, phone_number, name");
  return (rowLocal4 as { id: string; phone_number: string | null; name: string | null; achado_pelo_extra?: boolean } | null) ?? null;
}

export async function idsDoContatoEGemeos(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<string[]> {
  const ids = new Set<string>([contactId]);
  const { data: me } = await admin
    .from("contacts")
    .select("phone_number")
    .eq("organization_id", orgId)
    .eq("id", contactId)
    .maybeSingle();
  const phone = typeof me?.phone_number === "string" ? me.phone_number : null;
  if (!phone) return [...ids];
  const variantsLocal = phoneLookupVariants(phone);
  if (variantsLocal.length === 0) return [...ids];
  const { data: twins } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .in("phone_number", variantsLocal)
    .is("is_merged_into", null);
  for (const row of twins ?? []) {
    if (typeof row.id === "string") ids.add(row.id);
  }
  const ownerLocal = await contactOwnerOfExtra(admin, orgId, phone);
  if (ownerLocal) ids.add(ownerLocal.contactId);
  return [...ids];
}
