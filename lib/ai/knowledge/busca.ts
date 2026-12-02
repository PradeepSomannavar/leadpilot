
import type { SupabaseClient } from "@supabase/supabase-js";

import { embedText } from "@/lib/ai/embed";


export const LIMIAR_PADRAO_BUSCA = 0.4;


export const KNOWLEDGE_SEARCH_AUTHOR_KINDS = ["human", "ai"] as const;

export interface TrechoEncontrado {
  chunk_id: string;
  knowledge_source_id: string | null;

  source_name?: string | null;
  content: string;
  similarity: number;
}

export interface ResultadoDaBusca {

  trechos: TrechoEncontrado[];

  melhorSimilaridade: number | null;
}

export interface ParametrosDaBusca {
  organizationId: string;

  knowledgeSourceIds: string[];
  pergunta: string;
  topK: number;
  limiar: number;
}

interface RpcRow {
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


  const { embedding, model } = await embed(p.pergunta, {
    organizationId: p.organizationId,
    ponto: "embedding_consultar",
  });


  const FLOOR = -1;

  const { data, error } = await supabase.rpc("fn_buscar_trechos_das_fontes", {
    p_organization_id: p.organizationId,
    p_source_ids: p.knowledgeSourceIds,
    p_embedding: `[${embedding.join(",")}]`,
    p_k: p.topK,
    p_threshold: FLOOR,
    p_embedding_model: model,
  });

  if (error) {
    throw new Error(`busca_de_conhecimento_falhou: ${error.message}`);
  }

  const rows = (data ?? []) as RpcRow[];
  const best = rows.length > 0 ? Math.max(...rows.map((l) => l.similarity)) : null;

  return {
    trechos: rows
      .filter((l) => l.similarity >= p.limiar)
      .map((l) => ({
        chunk_id: l.chunk_id,
        knowledge_source_id: l.knowledge_source_id,
        source_name: l.source_name,
        content: l.content,
        similarity: l.similarity,
      })),
    melhorSimilaridade: best,
  };
}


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
    const { data: version } = await supabase
      .from("ai_agent_versions")
      .select("knowledge_source_ids")
      .eq("id", publishedVersionId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    const sources = (version as { knowledge_source_ids: string[] | null } | null)
      ?.knowledge_source_ids;
    if (sources && sources.length > 0) return sources;
  }


  const kbVersionId = (data as { active_kb_version_id: string | null }).active_kb_version_id;
  if (!kbVersionId) return [];

  const { data: legacySources } = await supabase
    .from("ai_knowledge_sources")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("active_kb_version_id", kbVersionId)
    .eq("is_active", true);

  return ((legacySources ?? []) as Array<{ id: string }>).map((f) => f.id);
}
