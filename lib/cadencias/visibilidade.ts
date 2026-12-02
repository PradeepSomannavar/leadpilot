
/**
 * A sessão enxerga este negócio? Lido pelo client da SESSÃO: a RLS de
 * `crm_leads` (`fn_can_view_lead`) decide, como nas rotas de negócio.
 */
import { createClient } from "@/lib/supabase/server";

export async function negocioVisivel(orgId: string, leadId: string): Promise<boolean | "erro"> {
  const session = await createClient();
  const { data, error } = await session.from("crm_leads").select("id").eq("organization_id", orgId).eq("id", leadId).maybeSingle();
  if (error) return "erro";
  return data !== null;
}
