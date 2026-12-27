import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhoneBR } from "../phone-variants";


type Admin = SupabaseClient;

export const DELETED_DATA_SUBJECT_REASON = "titular_apagado_a_pedido";

export const ANONYMIZED_CONTACT_REASON = "contato_anonimizado";

export type BatchDeleted = ReadonlySet<string>;

export interface BatchResponse {
  apagados: BatchDeleted;
  erro?: string;
}

export function batchPhones(phones: readonly string[]): string[] {
  const canon = phones
    .map((t) => canonicalPhoneBR(t))
    .filter((t) => t.trim().length > 0);
  return [...new Set(canon)];
}

export async function askDeletedBatchDataSubjects(
  admin: Admin,
  orgId: string,
  phonesLocal: readonly string[],
): Promise<BatchResponse> {
  const canon = batchPhones(phonesLocal);
  if (canon.length === 0) return { apagados: new Set() };

  const { data, error } = await admin.rpc(
    "fn_data_subjects_erased_on_request" as never,
    { p_org: orgId, p_telefones: canon } as never,
  );
  if (error) return { apagados: new Set(), erro: error.message };
  if (!Array.isArray(data)) return { apagados: new Set(), erro: "response without a list" };

  const deletedItems = data.filter((t): t is string => typeof t === "string").map((t) => canonicalPhoneBR(t));
  return { apagados: new Set(deletedItems) };
}
