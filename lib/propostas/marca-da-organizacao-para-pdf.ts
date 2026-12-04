import type { SupabaseClient } from "@supabase/supabase-js";

import { marcaDaOrganizacaoDeSettings } from "@/lib/branding/organizacao";
import { logoDaCamada } from "@/lib/branding/logo";

export interface MarcaDaOrganizacaoParaPdf {
  appName: string | null;
  accentHex: string | null;
  logoUrl: string | null;
}

/** SÓ a organização — nunca a instalação/revendedor nem o `.env` do produto. */
export async function marcaDaOrganizacaoParaPdf(
  db: SupabaseClient,
  organizationId: string,
): Promise<MarcaDaOrganizacaoParaPdf> {
  const { data } = await db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
  const brand = marcaDaOrganizacaoDeSettings((data as { settings?: unknown } | null)?.settings);
  if (!brand) return { appName: null, accentHex: null, logoUrl: null };
  const hex = (brand.accent_hex ?? "").trim();
  return {
    appName: brand.app_name ?? null,
    accentHex: hex.length > 0 ? hex : null,
    logoUrl: logoDaCamada(brand.logo_path, null),
  };
}
