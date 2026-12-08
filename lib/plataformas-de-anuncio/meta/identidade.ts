
import type { SupabaseClient } from "@supabase/supabase-js";

/** O que a credencial da Meta carrega para o `user_data` de business_messaging. */
export interface MetaConversionIdentity {

  pageId: string | null;

  whatsappBusinessAccountId: string | null;
}

export const NO_IDENTITY: MetaConversionIdentity = {
  pageId: null,
  whatsappBusinessAccountId: null,
};


export const META_ID_PATTERN = /^\d{5,64}$/;


function idValid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return META_ID_PATTERN.test(clean) ? clean : null;
}

/**
 * Lê os dois ids do `settings` da organização. Puro, para o teste poder
 * julgar a regra sem banco: `settings` é o jsonb inteiro (ou `null`).
 */
export function metaIdentity(settings: unknown): MetaConversionIdentity {
  if (!settings || typeof settings !== "object") return NO_IDENTITY;
  const conversions = (settings as Record<string, unknown>).conversions;
  if (!conversions || typeof conversions !== "object") return NO_IDENTITY;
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
export async function readMetaIdentity(
  admin: SupabaseClient,
  organizationId: string,
): Promise<MetaConversionIdentity> {
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`reading Meta's identity failed: ${error.message}`);
  return metaIdentity((data as { settings?: unknown } | null)?.settings);
}
