import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { tickCron } from './scheduler';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;
const NOW = Date.parse('2026-09-29T12:00:00Z');
const TIME = 3_600_000;
const cfg = { batchSize: 1, staggerWindowMs: 0, retryBaseMs: 1000, now: () => NOW };

function cron(over: Record<string, unknown>) {
  return {
    id: 'cron-1', organization_id: 'org-1', contact_id: 'contato-1', kind: 'every',
    interval_ms: String(TIME), cron_expr: null, tz: 'UTC', job_kind: 'followup_turn', payload: {},
    next_run_at: new Date(NOW - 1000), enabled: true, attempts: 0, max_attempts: 5,
    last_error: null, created_at: new Date(NOW), updated_at: new Date(NOW), operante: false,
    ...over,
  };
}

function poolWith(row: Record<string, unknown>) {
  const sqls: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      sqls.push({ sql, params });
      if (sql.includes('fn_org_operational')) return { rows: [row] };
      if (sql.includes('insert into job_queue')) return { rows: [{ id: 'job-1' }] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return { pool: { connect: async () => client } as unknown as pg.Pool, sqls };
}

describe('fireOneDue × paused organization', () => {
  it('recurring: advances next_run_at, does NOT enqueue, counts as skipped', async () => {
    const { pool, sqls } = poolWith(cron({}));
    const r = await tickCron(pool, cfg, log);
    expect(sqls.some((s) => s.sql.includes('insert into job_queue'))).toBe(false);
    const reschedules = sqls.find((s) => s.sql.startsWith('update cron_jobs set next_run_at'));
    expect(reschedules?.params).toEqual(['cron-1', new Date(NOW - 1000 + TIME)]);
    expect(reschedules?.sql).toContain("last_error = 'org_not_operational'");
    expect(sqls.some((s) => s.sql === 'commit')).toBe(true);
    expect(r).toEqual({ fired: 0, retried: 0, disabled: 0, skipped: 1 });
  });

  it("one-shot ('at'): ends with enabled=false without enqueueing", async () => {
    const { pool, sqls } = poolWith(cron({ kind: 'at', interval_ms: null }));
    await tickCron(pool, cfg, log);
    expect(sqls.some((s) => s.sql.includes('insert into job_queue'))).toBe(false);
    expect(sqls.some((s) => s.sql.startsWith('update cron_jobs set enabled = false'))).toBe(true);
  });

  it('operating organization: enqueues as always (control)', async () => {
    const { pool, sqls } = poolWith(cron({ operante: true }));
    const r = await tickCron(pool, cfg, log);
    expect(sqls.some((s) => s.sql.includes('insert into job_queue'))).toBe(true);
    expect(r.fired).toBe(1);
  });
});
