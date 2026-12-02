
import type { SupabaseClient } from "@supabase/supabase-js";

/** O que a credencial da Meta carrega para o `user_data` de business_messaging. */
export interface IdentidadeDaConversaoMeta {

  pageId: string | null;

  whatsappBusinessAccountId: string | null;
}

export const SEM_IDENTIDADE: IdentidadeDaConversaoMeta = {
  pageId: null,
  whatsappBusinessAccountId: null,
};


export const FORMA_DO_ID_META = /^\d{5,64}$/;


function idValid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return FORMA_DO_ID_META.test(clean) ? clean : null;
}

/**
 * Lê os dois ids do `settings` da organização. Puro, para o teste poder
 * julgar a regra sem banco: `settings` é o jsonb inteiro (ou `null`).
 */
export function identidadeDaMeta(settings: unknown): IdentidadeDaConversaoMeta {
  if (!settings || typeof settings !== "object") return SEM_IDENTIDADE;
  const conversions = (settings as Record<string, unknown>).conversions;
  if (!conversions || typeof conversions !== "object") return SEM_IDENTIDADE;
  const cfg = conversions as Record<string, unknown>;
  return {
    pageId: idValid(cfg.meta_page_id),
    whatsappBusinessAccountId: idValid(cfg.meta_whatsapp_business_account_id),
  };
}

/**
 * Lê a identidade pela credencial. LANÇA quando a leitura falha — mesmo
 * contrato de `lerVendaPeloCanal`:
 */
export async function lerIdentidadeDaMeta(
  admin: SupabaseClient,
  organizationId: string,
): Promise<IdentidadeDaConversaoMeta> {
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`reading Meta's identity failed: ${error.message}`);
  return identidadeDaMeta((data as { settings?: unknown } | null)?.settings);
}
