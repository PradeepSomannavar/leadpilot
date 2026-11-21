/** O INSTANTE DO ENVIO — quem sabe que horas são no fuso do canal (#3687). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { fusoDaOrganizacao } from "@/lib/automation/cron-de-data";
import type { InstanteDoEnvio } from "@/lib/variaveis/resolvedor";

/** O texto pede `{{saudacao}}`? (Só nesse caso vale a leitura extra.) */
export function usaSaudacao(texto: string): boolean {
  return /\{\{\s*saudacao\s*(?:\||\}\})/i.test(texto);
}

/**
 * Instante + fuso do envio, ou `undefined` quando o texto não usa saudação — e
 * aí o token continua literal, que é o comportamento de sempre.
 */
export async function instanteDoEnvio(
  admin: SupabaseClient,
  organizationId: string,
  ...textos: string[]
): Promise<InstanteDoEnvio | undefined> {
  if (!textos.some(usaSaudacao)) return undefined;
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
