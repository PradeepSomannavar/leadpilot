import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import {
  CACHE_RATIO_METRIC,
  CACHEABLE_INPUT_TOKENS_MIN,
  QUEUE_WAIT_METRIC,
  WALL_METRIC,
  evaluateCacheHitAlert,
  recordRunMetrics,
} from './metrics';

function fakePool(llmCalls: number) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('from llm_calls')) {
        return {
          rows: [
            {
              calls: llmCalls,
              input_tokens: 1000,
              output_tokens: 100,
              cache_read_tokens: 800,
              cost_cents: 1.5,
              llm_latency_ms: 2000,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  return { pool: pool as unknown as pg.Pool, consultas: queries };
}

const JOB = {
  id: '11111111-1111-4111-8111-111111111111',
  organization_id: '22222222-2222-4222-8222-222222222222',
  contact_id: '33333333-3333-4333-8333-333333333333',
  kind: 'inbound_turn' as const,
  created_at: new Date('2026-10-02T12:00:00.000Z'),

  claim_acquired_at: '2026-10-02 12:00:07.250000+00',
};

function insertFrom(queries: Array<{ sql: string; params: unknown[] }>) {
  const insert = queries.find((c) => c.sql.includes('insert into metrics'));
  if (!insert) throw new Error('nenhuma métrica foi gravada');
  const [org, labels, names, values, claim] = insert.params as [string, string, string[], number[], string | null];
  return { sql: insert.sql, org, labels: JSON.parse(labels) as Record<string, unknown>, names, values, claim };
}

describe("recordRunMetrics: queue waiting time and job duration", () => {
  it("records queue waiting as claim − created_at", async () => {
    const { pool, consultas: queries } = fakePool(3);
    const calls = await recordRunMetrics(pool, JOB);

    expect(calls).toBe(3);
    const ins = insertFrom(queries);
    const i = ins.names.indexOf(QUEUE_WAIT_METRIC);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(ins.values[i]).toBe(7250);
  });

  it("job duration uses the database clock since claim, never locked_at", async () => {
    const { pool, consultas: queries } = fakePool(3);
    await recordRunMetrics(pool, JOB);

    const ins = insertFrom(queries);
    expect(ins.sql).toContain(`'${WALL_METRIC}'`);
    expect(ins.sql).toContain('clock_timestamp() - $5::timestamptz');
    expect(ins.claim).toBe(JOB.claim_acquired_at);
    expect(queries.some((c) => c.sql.includes('locked_at'))).toBe(false);
  });

  it("a job without model calls still records timings and returns 0 for the cache alert", async () => {
    const { pool, consultas: queries } = fakePool(0);
    const calls = await recordRunMetrics(pool, JOB);

    expect(calls).toBe(0);
    const ins = insertFrom(queries);
    expect(ins.names).toEqual([QUEUE_WAIT_METRIC]);
  });

  it("labels contain ids only, never conversation content", async () => {
    const { pool, consultas: queries } = fakePool(1);
    await recordRunMetrics(pool, JOB);

    expect(insertFrom(queries).labels).toEqual({
      job_id: JOB.id,
      contact_id: JOB.contact_id,
      kind: JOB.kind,
    });
  });

  it("without a known claim or a call, records nothing", async () => {
    const { pool, consultas: queries } = fakePool(0);
    const calls = await recordRunMetrics(pool, { ...JOB, claim_acquired_at: undefined });

    expect(calls).toBe(0);
    expect(queries.some((c) => c.sql.includes('insert into metrics'))).toBe(false);
  });
});

interface FakeCall {
  purpose: string;
  provider: string;
  input_tokens: number;
  cache_read_tokens: number;
}

function poolWithCalls(calls: FakeCall[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const filter = `input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN}`;
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('from llm_calls')) {
        const cacheable = sql.includes(filter)
          ? calls.filter((c) => c.input_tokens >= CACHEABLE_INPUT_TOKENS_MIN)
          : calls;
        const sum = (list: FakeCall[], read: (c: FakeCall) => number): number =>
          list.reduce((t, c) => t + read(c), 0);
        return {
          rows: [
            {
              calls: calls.length,
              input_tokens: sum(calls, (c) => c.input_tokens),
              output_tokens: 0,
              cache_read_tokens: sum(calls, (c) => c.cache_read_tokens),
              cacheable_calls: cacheable.length,
              cacheable_input_tokens: sum(cacheable, (c) => c.input_tokens),
              cacheable_cache_read_tokens: sum(cacheable, (c) => c.cache_read_tokens),
              cost_cents: null,
              llm_latency_ms: 0,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
  return { pool: pool as unknown as pg.Pool, consultas: queries };
}

describe("recordRunMetrics: cache ratio uses only cacheable calls (#4362)", () => {
  it("sums only cacheable calls in the denominator, excluding the 800-token call", async () => {
    const { pool, consultas: queries } = poolWithCalls([

      { purpose: 'agent_turn', provider: 'anthropic', input_tokens: 3_700, cache_read_tokens: 1_850 },

      { purpose: 'classifier', provider: 'anthropic', input_tokens: 800, cache_read_tokens: 700 },
    ]);

    await recordRunMetrics(pool, JOB);

    const ins = insertFrom(queries);
    const i = ins.names.indexOf(CACHE_RATIO_METRIC);
    expect(i).toBeGreaterThanOrEqual(0);

    expect(ins.values[i]).toBeCloseTo(0.5, 6);

    expect(ins.values[ins.names.indexOf('run_input_tokens')]).toBe(4_500);
    expect(queries.some((c) => c.sql.includes(`input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN}`))).toBe(true);
  });

  it("a classifier-only run records no ratio: no cacheable calls to measure", async () => {
    const { pool, consultas: queries } = poolWithCalls([
      { purpose: 'classifier', provider: 'anthropic', input_tokens: 800, cache_read_tokens: 700 },
    ]);

    await recordRunMetrics(pool, JOB);

    const ins = insertFrom(queries);
    expect(ins.names).not.toContain(CACHE_RATIO_METRIC);
    expect(ins.names).toContain('run_llm_calls');
  });

  it("positive control: all calls cacheable and ratio matches expectations", async () => {
    const { pool, consultas: queries } = poolWithCalls([
      { purpose: 'agent_turn', provider: 'anthropic', input_tokens: 3_000, cache_read_tokens: 2_580 },
    ]);

    await recordRunMetrics(pool, JOB);

    const ins = insertFrom(queries);
    expect(ins.values[ins.names.indexOf(CACHE_RATIO_METRIC)]).toBeCloseTo(0.86, 6);
  });
});

interface FakeGroup {
  purpose: string;
  provider: string;
  calls: number;
  input_tokens: number;
  cache_read_tokens: number;
}

function alertPool(runs: number, groups: FakeGroup[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const inserts: unknown[][] = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('from metrics')) {
        return { rows: [{ runs, avg_ratio: 0.2 }] };
      }
      if (sql.includes('from llm_calls')) {
        return { rows: groups };
      }
      if (sql.includes('insert into agent_inbox_items')) {
        inserts.push(params);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    },
  };
  return { pool: pool as unknown as pg.Pool, consultas: queries, inserts };
}

function callAlertPool(runs: number, calls: FakeCall[]) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const inserts: unknown[][] = [];
  const filter = `input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN}`;
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('from metrics')) {
        return { rows: [{ runs, avg_ratio: 0.2 }] };
      }
      if (sql.includes('from llm_calls')) {
        const eligible = sql.includes(filter)
          ? calls.filter((c) => c.input_tokens >= CACHEABLE_INPUT_TOKENS_MIN)
          : calls;
        const groups = new Map<string, FakeGroup>();
        for (const c of eligible) {
          const key = `${c.purpose}|${c.provider}`;
          const g = groups.get(key) ?? {
            purpose: c.purpose,
            provider: c.provider,
            calls: 0,
            input_tokens: 0,
            cache_read_tokens: 0,
          };
          g.calls += 1;
          g.input_tokens += c.input_tokens;
          g.cache_read_tokens += c.cache_read_tokens;
          groups.set(key, g);
        }
        return { rows: [...groups.values()].sort((a, b) => b.input_tokens - a.input_tokens) };
      }
      if (sql.includes('insert into agent_inbox_items')) {
        inserts.push(params);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    },
  };
  return { pool: pool as unknown as pg.Pool, consultas: queries, inserts };
}

const KNOBS = { windowMs: 86_400_000, cacheHitAlertThreshold: 0.4, cacheHitAlertMinRuns: 3 };

describe("evaluateCacheHitAlert: decided only by cacheable calls (#4362)", () => {
  it("does not trigger when cacheable ratio is above target even if the old metric is 20%", async () => {


    const { pool, inserts } = alertPool(5, [
      { purpose: 'agent_turn', provider: 'anthropic', calls: 30, input_tokens: 60_000, cache_read_tokens: 36_000 },
      { purpose: 'checkpoint', provider: 'anthropic', calls: 3, input_tokens: 10_000, cache_read_tokens: 50 },
    ]);

    const res = await evaluateCacheHitAlert(pool, 'org-1', KNOBS);

    expect(res.alerted).toBe(false);
    expect(res.avgRatio).toBeCloseTo(36_050 / 70_000, 6);
    expect(inserts).toHaveLength(0);
  });

  it("without cacheable calls in the window, no ratio is evaluated or claimed", async () => {
    const { pool, inserts } = alertPool(5, []);

    const res = await evaluateCacheHitAlert(pool, 'org-1', KNOBS);

    expect(res.avgRatio).toBeNull();
    expect(res.alerted).toBe(false);
    expect(inserts).toHaveLength(0);
  });

  it("triggers below target and shows purpose/provider breakdown in the text", async () => {


    const { pool, inserts } = alertPool(318, [
      { purpose: 'agent_turn', provider: 'anthropic', calls: 10, input_tokens: 50_000, cache_read_tokens: 10_000 },
      { purpose: 'checkpoint', provider: 'anthropic', calls: 318, input_tokens: 10_000, cache_read_tokens: 23 },
    ]);

    const res = await evaluateCacheHitAlert(pool, 'org-1', KNOBS);

    expect(res.alerted).toBe(true);
    expect(inserts).toHaveLength(1);
    const body = String(inserts[0]?.[1] ?? '');
    expect(body).toContain('16.7%');
    expect(body).toContain('Cache ratio on cacheable calls (input ≥ 1024 tokens) of the last 318 runs in the window = 16.7% (target ≥ 40%).');
    expect(body).toContain('agent_turn 20.0% (10 chamadas)');
    expect(body).toContain('checkpoint 0.2% (318 chamadas)');
    expect(body).toContain('anthropic 16.7% (328 chamadas)');

    expect(body).not.toContain('Prefixo do prompt possivelmente');
  });

  it("the 800-token classifier stays outside the denominator: without the query filter, the alert would trigger", async () => {
    const calls: FakeCall[] = [
      ...Array.from({ length: 10 }, () => ({
        purpose: 'agent_turn',
        provider: 'openai',
        input_tokens: 5_000,
        cache_read_tokens: 2_500,
      })),
      ...Array.from({ length: 318 }, () => ({
        purpose: 'classifier',
        provider: 'openai',
        input_tokens: 800,
        cache_read_tokens: 0,
      })),
    ];
    const { pool, inserts } = callAlertPool(318, calls);

    const res = await evaluateCacheHitAlert(pool, 'org-1', KNOBS);

    expect(res.avgRatio).toBeCloseTo(0.5, 6);
    expect(res.alerted).toBe(false);
    expect(inserts).toHaveLength(0);
  });
});
