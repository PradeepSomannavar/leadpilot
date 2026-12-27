
import type { SupabaseClient } from "@supabase/supabase-js";

import { isAgentServing } from "@/lib/ai/agents/in-air";

export async function orgHasAutomation(
  supabase: Pick<SupabaseClient, "from">,
  organizationId: string,
): Promise<boolean | undefined> {


  const { data, error } = await supabase
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", organizationId)
    .is("archived_at", null);

  if (error) return undefined;
  return (data ?? []).some(isAgentServing);
}
