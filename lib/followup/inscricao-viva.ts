import type { SupabaseClient } from "@supabase/supabase-js";

/** A INSCRIÇÃO VIVA — o predicado do índice único, numa fonte só. */
export const STATUS_VIVOS = ["active", "waiting_reply", "paused_handoff", "paused_manual"] as const;

/** Quantos contatos por `in(...)`: a lista viaja na URL do PostgREST. */
export const LOTE_DE_CONTATOS = 100;

/**
 * Dos `contactIds`, quais JÁ têm um enrollment VIVO (qualquer fluxo da org — o
 * índice único é por organização e contato).
 */
export async function lerContatosComInscricaoViva(
  supabase: SupabaseClient,
  orgId: string,
  contactIds: readonly string[],
): Promise<Set<string>> {
  const vivos = new Set<string>();
  if (contactIds.length === 0) return vivos;
  for (let i = 0; i < contactIds.length; i += LOTE_DE_CONTATOS) {
    const { data, error } = await supabase
      .from("followup_enrollments")
      .select("contact_id")
      .eq("organization_id", orgId)
      .in("status", [...STATUS_VIVOS])
      .in("contact_id", contactIds.slice(i, i + LOTE_DE_CONTATOS));
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as Array<{ contact_id: string }>) vivos.add(row.contact_id);
  }
  return vivos;
}
