
import type { SupabaseClient } from "@supabase/supabase-js";

import { fusoDaOrganizacao } from "@/lib/automation/cron-de-data";
import type { InstanteDoEnvio } from "@/lib/variaveis/resolvedor";


export function usaSaudacao(text: string): boolean {
  return /\{\{\s*saudacao\s*(?:\||\}\})/i.test(text);
}


export async function instanteDoEnvio(
  admin: SupabaseClient,
  organizationId: string,
  ...texts: string[]
): Promise<InstanteDoEnvio | undefined> {
  if (!texts.some(usaSaudacao)) return undefined;
  const { data } = await admin
    .from("organizations")
    .select("timezone")
    .eq("id", organizationId)
    .maybeSingle();
  return {
    instante: new Date(),
    fuso: fusoDaOrganizacao((data as { timezone?: string | null } | null)?.timezone),
  };
}
