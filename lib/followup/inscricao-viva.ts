import type { SupabaseClient } from "@supabase/supabase-js";


export const STATUS_VIVOS = ["active", "waiting_reply", "paused_handoff", "paused_manual"] as const;


export const LOTE_DE_CONTATOS = 100;


export async function lerContatosComInscricaoViva(
  supabase: SupabaseClient,
  orgId: string,
  contactIds: readonly string[],
): Promise<Set<string>> {
  const live = new Set<string>();
  if (contactIds.length === 0) return live;
  for (let i = 0; i < contactIds.length; i += LOTE_DE_CONTATOS) {
    const { data, error } = await supabase
      .from("followup_enrollments")
      .select("contact_id")
      .eq("organization_id", orgId)
      .in("status", [...STATUS_VIVOS])
      .in("contact_id", contactIds.slice(i, i + LOTE_DE_CONTATOS));
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as Array<{ contact_id: string }>) live.add(row.contact_id);
  }
  return live;
}
