
import type { SupabaseClient } from "@supabase/supabase-js";

import { organizationTimeZone } from "@/lib/automation/cron-de-data";
import type { InstanteDoEnvio } from "@/lib/variaveis/resolvedor";


export function usesGreeting(text: string): boolean {
  return /\{\{\s*saudacao\s*(?:\||\}\})/i.test(text);
}


export async function sendInstant(
  admin: SupabaseClient,
  organizationId: string,
  ...texts: string[]
): Promise<InstanteDoEnvio | undefined> {
  if (!texts.some(usesGreeting)) return undefined;
  const { data } = await admin
    .from("organizations")
    .select("timezone")
    .eq("id", organizationId)
    .maybeSingle();
  return {
    instante: new Date(),
    fuso: organizationTimeZone((data as { timezone?: string | null } | null)?.timezone),
  };
}
