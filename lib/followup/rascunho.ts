import type { SupabaseClient } from "@supabase/supabase-js";

import type { FlowGraph } from "./graph-schema";


export async function rascunhoDoFluxo(
  supabase: SupabaseClient,
  pointer: {
    organization_id?: string;
    draft_graph: unknown;
    active_version_id: string | null;
  },
  organizationId: string,
): Promise<FlowGraph | null> {
  if (pointer.draft_graph) return pointer.draft_graph as FlowGraph;
  if (!pointer.active_version_id) return null;

  const { data } = await supabase
    .from("followup_flow_versions")
    .select("graph")
    .eq("id", pointer.active_version_id)
    .eq("organization_id", organizationId)
    .maybeSingle();



  return ((data as { graph?: FlowGraph } | null)?.graph as FlowGraph | undefined) ?? null;
}
