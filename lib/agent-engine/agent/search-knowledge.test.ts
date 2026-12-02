import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

vi.mock('@/lib/env', () => ({ env: {} }));

import { citationsFromHits, searchKnowledge } from './search-knowledge';

const hit = {
  chunk_id: 'c1', knowledge_source_id: 's1',
  content: 'Frete grátis acima de R$ 199.', similarity: 0.91, metadata: { source_type: 'faq' },
};

describe('searchKnowledge', () => {
  it('embeds query and returns RPC hits', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [hit] });
    const embed = vi.fn().mockResolvedValue({ embedding: [0.1, 0.2], promptTokens: 3, model: 'm' });
    const out = await searchKnowledge(
      { query } as unknown as pg.Pool,
      { organizationId: 'org1', kbVersionId: 'kb1', query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(out).toEqual({ ok: true, results: [hit] });
    expect(embed).toHaveBeenCalledWith('frete', {
      organizationId: 'org1',
      ponto: 'embedding_consultar',
    });


    expect(query.mock.calls[0]?.[1]).toEqual(['org1', 'kb1', '[0.1,0.2]', 5, -1]);
  });

  it('embedding errors become TEACHING errors, never exceptions', async () => {
    const embed = vi.fn().mockRejectedValue(new Error('embed_unavailable: no key'));
    const out = await searchKnowledge(
      { query: vi.fn() } as unknown as pg.Pool,
      { organizationId: 'org1', kbVersionId: 'kb1', query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('knowledge_unavailable');
  });

  it('RPC errors (pool.query) become TEACHING errors, never exceptions', async () => {
    const query = vi.fn().mockRejectedValue(new Error('rpc_error: pgvector dimension mismatch'));
    const embed = vi.fn().mockResolvedValue({ embedding: [0.1, 0.2], promptTokens: 3, model: 'm' });
    const out = await searchKnowledge(
      { query } as unknown as pg.Pool,
      { organizationId: 'org1', kbVersionId: 'kb1', query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.code).toBe('knowledge_unavailable');
      expect(out.error.message).toContain('unavailable');
    }
  });

  it('returns ONLY results above the threshold, even when requesting all from database', async () => {
    const pool = {
      query: async (sql: string) => {
        if (sql.includes('retrieve_top_k_chunks')) {
          return {
            rows: [
              { chunk_id: 'c1', knowledge_source_id: null, content: 'passa', similarity: 0.91, metadata: null },
              { chunk_id: 'c2', knowledge_source_id: null, content: 'nao passa', similarity: 0.70, metadata: null },
            ],
          };
        }
        return { rows: [] };
      },
    };

    const r = await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
      { embed: async () => ({ embedding: [0.1, 0.2] }) } as never,
    );

    expect(r.ok).toBe(true);

    expect(r.ok && r.results.map((h) => h.chunk_id)).toEqual(['c1']);
  });

  it('logs search with REAL top_score even when nothing passes threshold', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('retrieve_top_k_chunks')) {
          return {
            rows: [
              { chunk_id: 'c1', knowledge_source_id: null, content: 'quase', similarity: 0.703, metadata: null },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'entregam sábado?', topK: 5, threshold: 0.72, jobId: 'job-9' },
      { embed: async () => ({ embedding: [0.1, 0.2] }) } as never,
    );

    const record = queries.find((q) => q.sql.includes('knowledge_searches'));
    expect(record, 'a busca não foi registrada').toBeDefined();
    expect(record!.params[0]).toBe('org-1');
    expect(record!.params).toContain(0.703);
    expect(record!.params).toContain(0.72);
    expect(record!.params).toEqual(['org-1', 'job-9', 'kb-1', 0, 0.703, 0.72, [], null]);
  });

  it('calls RPC with the similarity floor, not the agent threshold', async () => {
    let paramsRpc: unknown[] = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('retrieve_top_k_chunks')) paramsRpc = params;
        return { rows: [] };
      },
    };

    await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
      { embed: async () => ({ embedding: [0.1] }) } as never,
    );

    expect(paramsRpc[4]).toBe(-1);
  });

  it('logging failure NEVER crashes search, but SHOUTS in logs', async () => {
    const pool = {
      query: async (sql: string) => {
        if (sql.includes('knowledge_searches')) throw new Error('tabela não existe');
        return {
          rows: [{ chunk_id: 'c1', knowledge_source_id: null, content: 'texto', similarity: 0.9, metadata: null }],
        };
      },
    };
    const warn = vi.fn();

    const r = await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
      { embed: async () => ({ embedding: [0.1] }), log: { info: vi.fn(), warn, error: vi.fn() } } as never,
    );

    expect(r.ok).toBe(true);
    expect(r.ok && r.results).toHaveLength(1);


    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ error: expect.stringContaining('tabela não existe') });
  });

  it('NaN top_score (zero embedding chunk) becomes null without poisoning the column', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('retrieve_top_k_chunks')) {


          return { rows: [{ chunk_id: 'c1', knowledge_source_id: null, content: 'lixo', similarity: NaN, metadata: null }] };
        }
        return { rows: [] };
      },
    };

    const r = await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
      { embed: async () => ({ embedding: [0.1] }) } as never,
    );

    expect(r.ok && r.results).toHaveLength(0);
    const recordLocal = queries.find((q) => q.sql.includes('knowledge_searches'));
    expect(recordLocal!.params[4]).toBeNull();
  });

  it('a NaN row does NOT invalidate top_score from valid rows in the same search', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('retrieve_top_k_chunks')) {
          return {
            rows: [
              { chunk_id: 'c1', knowledge_source_id: null, content: 'bom', similarity: 0.91, metadata: null },
              { chunk_id: 'c2', knowledge_source_id: null, content: 'lixo', similarity: NaN, metadata: null },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
      { embed: async () => ({ embedding: [0.1] }) } as never,
    );

    const recordLocal2 = queries.find((q) => q.sql.includes('knowledge_searches'));
    expect(recordLocal2!.params[4]).toBe(0.91);
  });

  it('top_score does not depend on RPC row order', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('retrieve_top_k_chunks')) {
          return {
            rows: [
              { chunk_id: 'c1', knowledge_source_id: null, content: 'a', similarity: 0.60, metadata: null },
              { chunk_id: 'c2', knowledge_source_id: null, content: 'b', similarity: 0.71, metadata: null },
            ],
          };
        }
        return { rows: [] };
      },
    };

    await searchKnowledge(
      pool as never,
      { organizationId: 'org-1', kbVersionId: 'kb-1', query: 'oi', topK: 5, threshold: 0.72 },
      { embed: async () => ({ embedding: [0.1] }) } as never,
    );

    const recordLocal3 = queries.find((q) => q.sql.includes('knowledge_searches'));
    expect(recordLocal3!.params[4]).toBe(0.71);
  });
});

describe('citationsFromHits', () => {
  it('maps hits to the UI Citation shape with truncated snippet and score', () => {
    const citations = citationsFromHits([{ ...hit, content: 'x'.repeat(500) }]);
    expect(citations).toHaveLength(1);
    const c = citations[0]!;
    expect(c).toMatchObject({ chunk_id: 'c1', knowledge_source_id: 's1', score: 0.91 });
    expect((c.snippet ?? '').length).toBeLessThanOrEqual(240);
  });
});

describe('searchKnowledge — query model determines comparison excerpts', () => {
  it('materials: query embedding model goes to RPC as a filter', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [hit] });
    const embed = vi.fn().mockResolvedValue({
      embedding: [0.1, 0.2], promptTokens: 3, model: 'google/gemini-embedding-001',
    });
    await searchKnowledge(
      { query } as unknown as pg.Pool,
      { organizationId: 'org1', knowledgeSourceIds: ['s1'], query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(query.mock.calls[0]?.[1]?.[5]).toBe('google/gemini-embedding-001');
  });

  it('legacy kbVersionId with OpenAI-only vectors and Google query: no search or invented excerpt', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [hit] });
    const embed = vi.fn().mockResolvedValue({
      embedding: [0.1, 0.2], promptTokens: 3, model: 'google/gemini-embedding-001',
    });
    const out = await searchKnowledge(
      { query } as unknown as pg.Pool,
      { organizationId: 'org1', kbVersionId: 'kb1', query: 'frete', topK: 5, threshold: 0.72 },
      { embed },
    );
    expect(out).toEqual({ ok: true, results: [] });
    const sqls = query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('retrieve_top_k_chunks'))).toBe(false);
  });
});
