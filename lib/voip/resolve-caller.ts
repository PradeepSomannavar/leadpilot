import type { SupabaseClient } from "@supabase/supabase-js";

import { encontrarContatoPorTelefoneComBloqueio } from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";

export interface ContatoDaChamada {
  id: string;
  /** Só `true` positivo recusa (fail-open: `false`/`null` segue como hoje). */
  is_blocked: boolean;
  is_personal: boolean;
}

export async function resolveOrCreateCallerContact(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<ContatoDaChamada | null> {
  const canonical = canonicalPhoneBR(rawPhone);
  if (!canonical || canonical === "unknown") return null;

  const existing = await encontrarContatoPorTelefoneComBloqueio(admin, orgId, canonical);
  if (existing)
    return {
      id: existing.id,
      is_blocked: existing.is_blocked === true,
      is_personal: existing.is_personal === true,
    };

  const { data, error } = await admin
    .from("contacts")
    .insert({
      organization_id: orgId,
      phone_number: canonical,
      source: "voip",
      source_metadata: { origem: "chamada_recebida" },
    })
    .select("id")
    .single();

  if (!error && data) return { id: data.id as string, is_blocked: false, is_personal: false };

  if (error?.code === "23505") {
    const after = await encontrarContatoPorTelefoneComBloqueio(admin, orgId, canonical);
    if (after)
      return {
        id: after.id,
        is_blocked: after.is_blocked === true,
        is_personal: after.is_personal === true,
      };
  }
  return null;
}
