/** QUEM CONSULTA O ACERVO — a pergunta por trás do selo "Consultado por". */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export interface AgenteQueUsa {
  id: string;
  nome: string;
  materiais: string[];
}

/**
 * `!ai_agents_published_version_id_fkey` não é enfeite: sem o nome da FK o
 * PostgREST responde PGRST201 e a tela inteira vira "nenhum assistente ainda". …
 */
export const COLUNAS_AGENTES_QUE_USAM =
  "id, name, versao_publicada:ai_agent_versions!ai_agents_published_version_id_fkey(id, knowledge_source_ids)";

interface LinhaAgenteQueUsa {
  id: string;
  name: string;
  versao_publicada: { id: string; knowledge_source_ids: string[] | null } | null;
}

/**
 * Só quem TEM versão publicada com material entra: a tela usa esta lista para
 * responder "se eu arquivar este material, quem para de saber dele?" — agente …
 */
export function montarAgentesQueUsam(linhas: LinhaAgenteQueUsa[]): AgenteQueUsa[] {
  return linhas
    .map((linha) => ({
      id: linha.id,
      nome: linha.name,
      materiais: linha.versao_publicada?.knowledge_source_ids ?? [],
    }))
    .filter((agente) => agente.materiais.length > 0);
}

export async function listarAgentesQueUsam(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<{ agentes: AgenteQueUsa[]; erro: string | null }> {
  const { data, error } = await supabase
    .from("ai_agents")
    .select(COLUNAS_AGENTES_QUE_USAM)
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
    agentes: montarAgentesQueUsam((data ?? []) as unknown as LinhaAgenteQueUsa[]),
    erro: null,
  };
}
