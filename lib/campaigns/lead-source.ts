
import type { SupabaseClient } from "@supabase/supabase-js";

export interface CampaignOrigin {
  campanhaId: string;
  nome: string;
  pipelineId: string | null;
  stageId: string | null;
}


export async function conversationCampaignOrigin(
  db: SupabaseClient,
  organizationId: string,
  conversationId: string | null | undefined,
): Promise<CampaignOrigin | null> {
  if (!conversationId) return null;
  try {
    const { data, error } = await db
      .from("campaign_recipients")
      .select("campaign_id, campaigns(name, pipeline_id, stage_id)")
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .order("sent_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;

    const row = data as unknown as {
      campaign_id: string;
      campaigns: { name: string; pipeline_id: string | null; stage_id: string | null } | null;
    };
    if (!row.campaigns) return null;
    return {
      campanhaId: row.campaign_id,
      nome: row.campaigns.name,
      pipelineId: row.campaigns.pipeline_id,
      stageId: row.campaigns.stage_id,
    };
  } catch {
    return null;
  }
}


export function originMarker(origin: CampaignOrigin): {
  source: string;
  source_metadata: Record<string, unknown>;
} {
  return {


    source: CAMPAIGN_ORIGIN,
    source_metadata: { campaign_id: origin.campanhaId, campaign_name: origin.nome },
  };
}

export const CAMPAIGN_ORIGIN = "campanha";
