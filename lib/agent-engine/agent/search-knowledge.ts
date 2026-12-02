
import type pg from 'pg';

import { embedText } from '@/lib/ai/embed';
import { MODELO_DE_EMBEDDING_DO_GOOGLE } from '@/lib/ai/embeddings/chave';
import type { Citation } from '@/lib/ai/citations/types';
import type { Logger } from '../obs/logger';

export interface KnowledgeHit {
  chunk_id: string;
  knowledge_source_id: string | null;
  content: string;
  similarity: number;
  metadata: Record<string, unknown> | null;

  source_name?: string | null;
}

export type SearchKnowledgeResult =
  | { ok: true; results: KnowledgeHit[] }
  | { ok: false; error: { code: string; message: string } };


const FLOOR_SIMILARITY = -1;

export async function searchKnowledge(
  pool: pg.Pool,
  args: {
    organizationId: string;

    knowledgeSourceIds?: string[];

    kbVersionId?: string | null;
    query: string;
    topK: number;
    threshold: number;

    jobId?: string | null;

    agentId?: string | null;
  },
  deps?: { embed?: typeof embedText; log?: Logger },
): Promise<SearchKnowledgeResult> {
  const embed = deps?.embed ?? embedText;
  const sources = args.knowledgeSourceIds ?? [];
  const usesSources = sources.length > 0;

  if (!usesSources && !args.kbVersionId) {
    return {
      ok: false,
      error: {
        code: 'no_knowledge_base',
        message:
          'this agent has no reference material enabled — reply with what you already know and don\'t make up facts.',
      },
    };
  }

  try {
    const { embedding, model } = await embed(args.query, {
      organizationId: args.organizationId,
      ponto: 'embedding_consultar',
    });
    const vec = `[${embedding.join(',')}]`;


    const { rows } = usesSources
      ? await pool.query<KnowledgeHit>(
          `select chunk_id, knowledge_source_id, source_name, content, similarity, metadata
           from fn_buscar_trechos_das_fontes($1, $2::uuid[], $3::vector, $4, $5, $6)`,
          [args.organizationId, sources, vec, args.topK, FLOOR_SIMILARITY, model],
        )
      : model === MODELO_DE_EMBEDDING_DO_GOOGLE
        ?

          { rows: [] as KnowledgeHit[] }
        : await pool.query<KnowledgeHit>(
          `select chunk_id, knowledge_source_id, content, similarity, metadata
           from retrieve_top_k_chunks($1, $2, $3::vector, $4, $5)`,
          [args.organizationId, args.kbVersionId, vec, args.topK, FLOOR_SIMILARITY],
        );

    const results = rows.filter((r) => r.similarity >= args.threshold);


    const largestScore = Math.max(...rows.map((r) => r.similarity).filter(Number.isFinite));
    const topScore = Number.isFinite(largestScore) ? largestScore : null;



    try {
      await pool.query(
        `insert into knowledge_searches
           (organization_id, job_id, kb_version_id, hits, top_score, threshold,
            knowledge_source_ids, agent_id)
         values ($1, $2, $3, $4, $5, $6, $7::uuid[], $8)`,
        [
          args.organizationId,
          args.jobId ?? null,
          args.kbVersionId ?? null,
          results.length,
          topScore,
          args.threshold,
          sources,
          args.agentId ?? null,
        ],
      );
    } catch (err) {


      deps?.log?.warn('busca de conhecimento não registrada', {
        error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
      });
    }

    return { ok: true, results };
  } catch (err) {


    const detail = err instanceof Error ? err.message : String(err);
    if (detail.includes('embedding_sem_chave') || /SemChaveDeEmbedding/.test(detail)) {
      return {
        ok: false,
        error: {
          code: 'knowledge_sem_chave',
          message:
            'looking up the company\'s material is turned off because there\'s no AI key — reply with what you already know and don\'t make up facts.',
        },
      };
    }
    return {
      ok: false,
      error: {
        code: 'knowledge_unavailable',
        message:
          'the knowledge base is unavailable right now — reply with what you already know and don\'t make up facts.',
      },
    };
  }
}


export function citationsFromHits(hits: KnowledgeHit[]): Citation[] {
  return hits.map((h) => ({
    chunk_id: h.chunk_id,
    knowledge_source_id: h.knowledge_source_id,
    score: h.similarity,
    snippet: h.content.slice(0, 240),
    ...(h.metadata !== null ? { metadata: h.metadata } : {}),
  }));
}
