
import { createClient } from "@/lib/supabase/server";

export async function visibleDeal(orgId: string, leadId: string): Promise<boolean | "erro"> {
  const session = await createClient();
  const { data, error } = await session.from("crm_leads").select("id").eq("organization_id", orgId).eq("id", leadId).maybeSingle();
  if (error) return "erro";
  return data !== null;
}
