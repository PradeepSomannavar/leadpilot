/**
 * "Enviar vendas pelo canal da conversa" — a chave da venda pelo canal
 * intermediado (decisão do dono no doc 76, PR #1819).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export function vendaPeloCanalLigada(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const conversions = (settings as Record<string, unknown>).conversions;
  if (!conversions || typeof conversions !== "object") return false;
  return (conversions as Record<string, unknown>).report_via_channel === true;
}

/** Lê a chave da organização. LANÇA quando a leitura falha: quem chama espera e tenta de novo. */
export async function lerVendaPeloCanal(
  admin: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`reading the key failed: ${error.message}`);
  return vendaPeloCanalLigada((data as { settings?: unknown } | null)?.settings);
}
