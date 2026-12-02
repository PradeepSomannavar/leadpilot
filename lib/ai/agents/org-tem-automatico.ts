
import type { SupabaseClient } from "@supabase/supabase-js";

import { agenteAtende } from "@/lib/ai/agents/no-ar";

export async function orgTemAutomatico(
  supabase: Pick<SupabaseClient, "from">,
  organizationId: string,
): Promise<boolean | undefined> {


  const { data, error } = await supabase
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", organizationId)
    .is("archived_at", null);

  if (error) return undefined;
  return (data ?? []).some(agenteAtende);
}
