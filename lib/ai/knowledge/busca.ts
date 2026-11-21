/** Busca na base de conhecimento da organizacao — operacao unica, compartilhada. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { embedText } from "@/lib/ai/embed";

/**
 * Limiar do CAMINHO DO HUMANO — o mesmo que a ferramenta MCP `crm_search_knowledge`
 * usa. Mora aqui, e não em `lib/mcp/tools/evolucao.ts`, por um motivo prático:
 */
export const LIMIAR_PADRAO_BUSCA = 0.4;

/**
 * Vocabulário de `knowledge_searches.author_kind` (CHECK da 0484, par vigiado em
 * `tests/invariants/vocabulario-banco-x-typescript.test.ts`).
 */
export const KNOWLEDGE_SEARCH_AUTHOR_KINDS = ["human", "ai"] as const;

export interface TrechoEncontrado {
  chunk_id: string;
  knowledge_source_id: string | null;
  /** Nome do material de onde o trecho saiu — a resposta cita a origem. */
  source_name?: string | null;
  content: string;
  similarity: number;
}

export interface ResultadoDaBusca {
  /** Trechos acima do limiar, do mais parecido para o menos. */
  trechos: TrechoEncontrado[];
  /** Similaridade do MELHOR candidato, mesmo quando ele nao passou no limiar. */
  melhorSimilaridade: number | null;
}

export interface ParametrosDaBusca {
  organizationId: string;
  /** Materiais que quem pergunta pode ler. */
  knowledgeSourceIds: string[];
  pergunta: string;
  topK: number;
  limiar: number;
}

interface LinhaDaRpc {
  chunk_id: string;
  knowledge_source_id: string | null;
  source_name: string | null;
  content: string;
  similarity: number;
}

export async function buscarConhecimento(
  supabase: SupabaseClient,
  p: ParametrosDaBusca,
  deps?: { embed?: typeof embedText },
): Promise<ResultadoDaBusca> {
  if (p.knowledgeSourceIds.length === 0) {
    return { trechos: [], melhorSimilaridade: null };
  }

  const embed = deps?.embed ?? embedText;
  // `model` é o que calculou ESTA pergunta; a busca só compara com trechos do
  // mesmo modelo — trocar de provedor não mistura vetores de mapas diferentes.
  const { embedding, model } = await embed(p.pergunta, {
    organizationId: p.organizationId,
    ponto: "embedding_consultar",
  });

  // Piso real da similaridade de cosseno (1 - distancia, distancia em [0,2]).
  const PISO = -1;

  const { data, error } = await supabase.rpc("fn_buscar_trechos_das_fontes", {
    p_organization_id: p.organizationId,
    p_source_ids: p.knowledgeSourceIds,
    p_embedding: `[${embedding.join(",")}]`,
    p_k: p.topK,
    p_threshold: PISO,
    p_embedding_model: model,
  });

  if (error) {
    throw new Error(`busca_de_conhecimento_falhou: ${error.message}`);
  }

  const linhas = (data ?? []) as LinhaDaRpc[];
  const melhor = linhas.length > 0 ? Math.max(...linhas.map((l) => l.similarity)) : null;

  return {
    trechos: linhas
      .filter((l) => l.similarity >= p.limiar)
      .map((l) => ({
        chunk_id: l.chunk_id,
        knowledge_source_id: l.knowledge_source_id,
        source_name: l.source_name,
        content: l.content,
        similarity: l.similarity,
      })),
    melhorSimilaridade: melhor,
  };
}

/** Resolve QUAIS materiais o agente pode consultar. */
export async function resolverAcervoDoAgente(
  supabase: SupabaseClient,
  organizationId: string,
  agentId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("ai_agents")
    .select("active_kb_version_id, published_version_id")
    .eq("id", agentId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) throw new Error(`acervo_do_agente_falhou: ${error.message}`);
  if (!data) return [];

  const publishedVersionId = (data as { published_version_id: string | null }).published_version_id;
  if (publishedVersionId) {
    const { data: versao } = await supabase
      .from("ai_agent_versions")
      .select("knowledge_source_ids")
      .eq("id", publishedVersionId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    const fontes = (versao as { knowledge_source_ids: string[] | null } | null)
      ?.knowledge_source_ids;
    if (fontes && fontes.length > 0) return fontes;
  }

  // Reserva legada: os materiais que ainda apontam para a versao ativa do agente.
  const kbVersionId = (data as { active_kb_version_id: string | null }).active_kb_version_id;
  if (!kbVersionId) return [];

  const { data: fontesLegadas } = await supabase
    .from("ai_knowledge_sources")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("active_kb_version_id", kbVersionId)
    .eq("is_active", true);

  return ((fontesLegadas ?? []) as Array<{ id: string }>).map((f) => f.id);
}
