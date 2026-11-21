/** A campanha que fez esta conversa existir — e o que ela decide sobre o card. */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface OrigemDeCampanha {
  campanhaId: string;
  nome: string;
  pipelineId: string | null;
  stageId: string | null;
}

/** A campanha que criou ESTA conversa, se houver. */
export async function origemDeCampanhaDaConversa(
  db: SupabaseClient,
  organizationId: string,
  conversationId: string | null | undefined,
): Promise<OrigemDeCampanha | null> {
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

    const linha = data as unknown as {
      campaign_id: string;
      campaigns: { name: string; pipeline_id: string | null; stage_id: string | null } | null;
    };
    if (!linha.campaigns) return null;
    return {
      campanhaId: linha.campaign_id,
      nome: linha.campaigns.name,
      pipelineId: linha.campaigns.pipeline_id,
      stageId: linha.campaigns.stage_id,
    };
  } catch {
    return null;
  }
}

/** O que vai para `crm_leads.source` e `source_metadata` quando veio de campanha. */
export function marcaDaOrigem(origem: OrigemDeCampanha): {
  source: string;
  source_metadata: Record<string, unknown>;
} {
  return {
    // Vocabulário ABERTO (`crm_leads.source` não tem CHECK, pela doutrina de
    // clone): a constante vive aqui e ninguém escreve a string literal solta.
    source: ORIGEM_CAMPANHA,
    source_metadata: { campaign_id: origem.campanhaId, campaign_name: origem.nome },
  };
}

export const ORIGEM_CAMPANHA = "campanha";
