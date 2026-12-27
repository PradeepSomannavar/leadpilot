
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export interface AgentUsingKnowledge {
  id: string;
  nome: string;
  materiais: string[];
}


export const AGENTS_USING_KNOWLEDGE_COLUMNS =
  "id, name, versao_publicada:ai_agent_versions!ai_agents_published_version_id_fkey(id, knowledge_source_ids)";

interface UsingAgentRow {
  id: string;
  name: string;
  versao_publicada: { id: string; knowledge_source_ids: string[] | null } | null;
}


export function buildAgentsUsingKnowledge(rows: UsingAgentRow[]): AgentUsingKnowledge[] {
  return rows
    .map((row) => ({
      id: row.id,
      nome: row.name,
      materiais: row.versao_publicada?.knowledge_source_ids ?? [],
    }))
    .filter((agent) => agent.materiais.length > 0);
}

export async function listAgentsUsingKnowledge(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<{ agentes: AgentUsingKnowledge[]; erro: string | null }> {
  const { data, error } = await supabase
    .from("ai_agents")
    .select(AGENTS_USING_KNOWLEDGE_COLUMNS)
    .eq("organization_id", organizationId)
    .is("archived_at", null);

  if (error) {
    logger.error(
      "[ai/knowledge] não consegui listar quem consulta o acervo — o selo vai dizer 'nenhum assistente ainda'",
      {
        organization_id: organizationId,
        code: error.code ?? null,
        detail: error.message.slice(0, 200),
      },
    );
    return { agentes: [], erro: error.message };
  }

  return {
    agentes: buildAgentsUsingKnowledge((data ?? []) as unknown as UsingAgentRow[]),
    erro: null,
  };
}
