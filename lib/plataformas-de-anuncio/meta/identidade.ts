/**
 * A identidade da Página ou da conta do WhatsApp Business que a Meta COBRA em
 * `user_data` quando a conversão veio de clique-para-WhatsApp (#2098).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** O que a credencial da Meta carrega para o `user_data` de business_messaging. */
export interface IdentidadeDaConversaoMeta {
  /** ID da Página do Facebook ligada ao clique-para-WhatsApp. */
  pageId: string | null;
  /** ID da conta do WhatsApp Business (WABA) ligada ao conjunto de dados. */
  whatsappBusinessAccountId: string | null;
}

export const SEM_IDENTIDADE: IdentidadeDaConversaoMeta = {
  pageId: null,
  whatsappBusinessAccountId: null,
};

/** Id da Meta: só dígitos, com folga para os dois formatos (Página e WABA). */
export const FORMA_DO_ID_META = /^\d{5,64}$/;

/**
 * O que não casar volta `null` — valor torto não vai para o fio, porque uma
 * recusa da Meta por id malformado seria indistinguível da recusa por id faltando.
 */
function idValido(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return FORMA_DO_ID_META.test(limpo) ? limpo : null;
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
    pageId: idValido(cfg.meta_page_id),
    whatsappBusinessAccountId: idValido(cfg.meta_whatsapp_business_account_id),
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
