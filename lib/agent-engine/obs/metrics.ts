
import type pg from 'pg';

import { MIN_TOKENS_DE_ENTRADA_PARA_CACHE } from '../../ai/cache-de-prompt';
import { sessionHealthMetrics, type SessionHealthMetric } from '../edge/crm/session-watchdog';
import type { JobRow, Queryable } from '../queue/queue';


export const CACHE_RATIO_METRIC = 'run_cache_read_ratio';


export const CACHEABLE_INPUT_TOKENS_MIN = MIN_TOKENS_DE_ENTRADA_PARA_CACHE;


export const QUEUE_WAIT_METRIC = 'run_queue_wait_ms';


export const WALL_METRIC = 'run_wall_ms';


export const CACHE_ALERT_REF_KIND = 'cache_hit_ratio';


export interface CacheAlertKnobs {

  windowMs: number;

  cacheHitAlertThreshold: number;

  cacheHitAlertMinRuns: number;
}


export async function recordRunMetrics(
  db: pg.Pool,
  job: Pick<JobRow, 'id' | 'organization_id' | 'contact_id' | 'kind' | 'created_at' | 'claim_acquired_at'>,
): Promise<number> {
  const { rows } = await db.query<{
    calls: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cacheable_calls: number;
    cacheable_input_tokens: number;
    cacheable_cache_read_tokens: number;
    cost_cents: number | null;
    llm_latency_ms: number;
  }>(


    `select count(*)::int as calls,
            coalesce(sum(input_tokens), 0)::float8 as input_tokens,
            coalesce(sum(output_tokens), 0)::float8 as output_tokens,
            coalesce(sum(cache_read_tokens), 0)::float8 as cache_read_tokens,
            count(*) filter (where input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN})::int as cacheable_calls,
            coalesce(sum(input_tokens) filter (where input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN}), 0)::float8
              as cacheable_input_tokens,
            coalesce(sum(cache_read_tokens) filter (where input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN}), 0)::float8
              as cacheable_cache_read_tokens,
            (sum(cost_cents))::float8 as cost_cents,
            coalesce(sum(latency_ms), 0)::float8 as llm_latency_ms
     from llm_calls
     where organization_id = $1 and job_id = $2`,
    [job.organization_id, job.id],
  );
  const agg = rows[0];
  const calls = agg?.calls ?? 0;
  const names: string[] = [];
  const values: number[] = [];
  const push = (name: string, value: number | null): void => {
    if (value !== null) {
      names.push(name);
      values.push(value);
    }
  };
  if (agg !== undefined && calls > 0) {
    push('run_llm_calls', agg.calls);
    push('run_input_tokens', agg.input_tokens);
    push('run_output_tokens', agg.output_tokens);
    push('run_cache_read_tokens', agg.cache_read_tokens);


    if (agg.cacheable_calls > 0) {
      push(
        CACHE_RATIO_METRIC,
        agg.cacheable_input_tokens > 0 ? agg.cacheable_cache_read_tokens / agg.cacheable_input_tokens : 0,
      );
    }

    push('run_cost_cents', agg.cost_cents);

    push('run_llm_latency_ms', agg.llm_latency_ms);
  }
  const claim = job.claim_acquired_at ?? null;
  if (claim !== null) {
    push(QUEUE_WAIT_METRIC, Math.max(0, new Date(claim).getTime() - new Date(job.created_at).getTime()));
  }
  if (names.length === 0) {
    return calls;
  }

  // labels SÓ ids/atribuição (job_id É o run id) — PII jamais.
  // `$1::uuid` explícito:
  const labels = { job_id: job.id, contact_id: job.contact_id, kind: job.kind };
  await db.query(
    `insert into metrics (organization_id, name, labels, value)
     select $1::uuid, t.name, $2::jsonb, t.value
     from unnest($3::text[], $4::float8[]) as t(name, value)
     union all
     select $1::uuid, '${WALL_METRIC}', $2::jsonb,
            greatest(0, extract(epoch from (clock_timestamp() - $5::timestamptz)) * 1000)
     where $5::timestamptz is not null`,
    [job.organization_id, JSON.stringify(labels), names, values, claim],
  );
  return calls;
}

export interface CacheAlertResult {

  runs: number;

  avgRatio: number | null;

  alerted: boolean;
}


interface CacheSlice {
  purpose: string;
  provider: string;
  calls: number;
  input_tokens: number;
  cache_read_tokens: number;
}

interface AggregatedSlice {
  nome: string;
  calls: number;
  input_tokens: number;
  cache_read_tokens: number;
}

const inPercent = (cacheRead: number, input: number): string =>
  `${(input > 0 ? (cacheRead / input) * 100 : 0).toFixed(1)}%`;


function aggregateBy(rows: CacheSlice[], key: 'purpose' | 'provider'): AggregatedSlice[] {
  const map = new Map<string, AggregatedSlice>();
  for (const row of rows) {
    const name = row[key];
    const current = map.get(name) ?? { nome: name, calls: 0, input_tokens: 0, cache_read_tokens: 0 };
    current.calls += row.calls;
    current.input_tokens += row.input_tokens;
    current.cache_read_tokens += row.cache_read_tokens;
    map.set(name, current);
  }
  return [...map.values()].sort((a, b) => b.input_tokens - a.input_tokens);
}


function describeSlice(slice: AggregatedSlice[]): string {
  return slice
    .map(
      (r) =>
        `${r.nome} ${inPercent(r.cache_read_tokens, r.input_tokens)} ` +
        `(${r.calls} ${r.calls === 1 ? 'chamada' : 'chamadas'})`,
    )
    .join(' · ');
}


export async function evaluateCacheHitAlert(
  db: pg.Pool,
  tenantId: string,
  knobs: CacheAlertKnobs,
): Promise<CacheAlertResult> {
  const { rows: runRows } = await db.query<{ runs: number }>(
    `select count(*)::int as runs
     from metrics
     where organization_id = $1 and name = $2
       and created_at >= now() - ($3 * interval '1 millisecond')`,
    [tenantId, CACHE_RATIO_METRIC, knobs.windowMs],
  );
  const runs = runRows[0]?.runs ?? 0;


  const { rows } = await db.query<CacheSlice>(
    `select purpose, provider,
            count(*)::int as calls,
            coalesce(sum(input_tokens), 0)::float8 as input_tokens,
            coalesce(sum(cache_read_tokens), 0)::float8 as cache_read_tokens
     from llm_calls
     where organization_id = $1
       and created_at >= now() - ($2 * interval '1 millisecond')
       and input_tokens >= ${CACHEABLE_INPUT_TOKENS_MIN}
     group by purpose, provider
     order by input_tokens desc, purpose, provider`,
    [tenantId, knobs.windowMs],
  );
  const slice: CacheSlice[] = rows.map((r) => ({
    purpose: r.purpose,
    provider: r.provider,
    calls: Number(r.calls),
    input_tokens: Number(r.input_tokens),
    cache_read_tokens: Number(r.cache_read_tokens),
  }));
  const totalInput = slice.reduce((t, r) => t + r.input_tokens, 0);
  const totalCacheRead = slice.reduce((t, r) => t + r.cache_read_tokens, 0);

  const avgRatio = totalInput > 0 ? totalCacheRead / totalInput : null;

  if (runs < knobs.cacheHitAlertMinRuns || avgRatio === null || avgRatio >= knobs.cacheHitAlertThreshold) {
    return { runs, avgRatio, alerted: false };
  }
  const res = await db.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind)
     select $1, 'other', 'warn',
            'Cache hit de prompt abaixo do alvo — custo por run acima do esperado',
            $2,
            $3
     where not exists (
       select 1 from agent_inbox_items
       where organization_id = $1 and ref_kind = $3 and status = 'open'
     )`,
    [
      tenantId,
      `Cache ratio on cacheable calls (input ≥ ${CACHEABLE_INPUT_TOKENS_MIN} tokens) of the last ${runs} runs in the window = ${(avgRatio * 100).toFixed(1)}% (target ≥ ${(knobs.cacheHitAlertThreshold * 100).toFixed(0)}%). Breakdown by purpose: ${describeSlice(aggregateBy(slice, 'purpose'))}. Breakdown by provider: ${describeSlice(aggregateBy(slice, 'provider'))}. Calls with input below that minimum are left out of the count — no provider caches a prefix that size, so they say nothing about the prompt prefix. The breakdown above shows where the ratio drops; measure the cause before concluding (prompt prefix or volatile content before the last breakpoint — see CLAUDE.md rule 15).`,
      CACHE_ALERT_REF_KIND,
    ],
  );
  return { runs, avgRatio, alerted: (res.rowCount ?? 0) > 0 };
}

export interface MetricsSnapshot {
  window_ms: number;

  runs: {
    count: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;

    cache_read_ratio_avg: number | null;

    cost_cents: number | null;
    avg_llm_latency_ms: number | null;
  };

  queue: { pending: number; running: number; dead: number };

  sends: { requested: number; accepted: number; queued: number; vetoed: number; failed: number };

  sessions: SessionHealthMetric[];
}


export async function profundidadeDaFilaViva(
  db: Queryable,
): Promise<{ pending: number; running: number }> {
  const { rows } = await db.query<{ pending: number; running: number }>(
    `select (select count(*)::int from job_queue where status = 'pending') as pending,
            (select count(*)::int from job_queue where status = 'running') as running`,
  );
  return { pending: rows[0]?.pending ?? 0, running: rows[0]?.running ?? 0 };
}


export async function metricsSnapshot(db: pg.Pool, windowMs: number): Promise<MetricsSnapshot> {
  const { rows: runRows } = await db.query<{
    count: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_read_ratio_avg: number | null;
    cost_cents: number | null;
    avg_llm_latency_ms: number | null;
  }>(
    `select count(*) filter (where name = '${CACHE_RATIO_METRIC}')::int as count,
            coalesce(sum(value) filter (where name = 'run_input_tokens'), 0)::float8 as input_tokens,
            coalesce(sum(value) filter (where name = 'run_output_tokens'), 0)::float8 as output_tokens,
            coalesce(sum(value) filter (where name = 'run_cache_read_tokens'), 0)::float8 as cache_read_tokens,
            (avg(value) filter (where name = '${CACHE_RATIO_METRIC}'))::float8 as cache_read_ratio_avg,
            (sum(value) filter (where name = 'run_cost_cents'))::float8 as cost_cents,
            (avg(value) filter (where name = 'run_llm_latency_ms'))::float8 as avg_llm_latency_ms
     from metrics
     where created_at >= now() - ($1 * interval '1 millisecond')`,
    [windowMs],
  );
  const runs = runRows[0] ?? {
    count: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_read_ratio_avg: null,
    cost_cents: null,
    avg_llm_latency_ms: null,
  };

  const queue = { pending: 0, running: 0, dead: 0 };
  const { rows: queueRows } = await db.query<{ status: string; n: number }>(
    'select status, count(*)::int as n from job_queue group by status',
  );
  for (const row of queueRows) {
    if (row.status in queue) queue[row.status as keyof typeof queue] = row.n;
  }

  const sends = { requested: 0, accepted: 0, queued: 0, vetoed: 0, failed: 0 };
  const { rows: sendRows } = await db.query<{ status: string; n: number }>(
    `select status, count(*)::int as n from send_ledger
     where created_at >= now() - ($1 * interval '1 millisecond')
     group by status`,
    [windowMs],
  );
  for (const row of sendRows) {
    if (row.status in sends) sends[row.status as keyof typeof sends] = row.n;
  }

  const sessions = await sessionHealthMetrics(db);

  return {
    window_ms: windowMs,
    runs: {
      count: runs.count,
      input_tokens: runs.input_tokens,
      output_tokens: runs.output_tokens,
      cache_read_tokens: runs.cache_read_tokens,
      cache_read_ratio_avg: runs.cache_read_ratio_avg,
      cost_cents: runs.cost_cents,
      avg_llm_latency_ms: runs.avg_llm_latency_ms,
    },
    queue,
    sends,
    sessions,
  };
}
