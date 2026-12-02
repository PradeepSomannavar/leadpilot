import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  runBeforeSend,
  type RunBeforeSendArgs,
} from '@/lib/agent-engine/guardrails/before-send';

type Events = string[];


const clock = (): number => performance.now();


function poolFalse(events: Events) {
  const client = {
    query: vi.fn(async (sql: string): Promise<{ rows: unknown[] }> => {
      const s = String(sql).toLowerCase().trim();
      if (s.includes('pg_advisory_xact_lock')) events.push('lock');
      if (s === 'begin') events.push('begin');
      if (s === 'commit') events.push('commit');
      if (s === 'rollback') events.push('rollback');
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn(async () => {
      events.push('connect');
      return client;
    }),
    query: vi.fn().mockResolvedValue({ rows: [{ id: 'trace-1' }] }),
  };
  return { pool: pool as unknown as pg.Pool, client, cru: pool };
}

function argsShift(
  pool: pg.Pool,
  extras: Partial<RunBeforeSendArgs> = {},
): RunBeforeSendArgs {
  return {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    jobId: '00000000-0000-4000-8000-000000000003',
    channelSessionId: '00000000-0000-4000-8000-000000000004',
    body: 'Olá! Segue o orçamento que você pediu.',
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date('2026-09-17T12:00:00.000Z'),
    rng: () => 0,
    sleep: async () => {},
    gates: [],
    send: async () => ({ kind: 'sent', idempotencyKey: 'k', messageId: 'm' }),
    ...extras,
  };
}

describe('human break is paid OUTSIDE number lock possession (#654)', () => {
  it('wait runs before guardrail takes connection — no transactions open', async () => {
    const events: Events = [];
    const { pool } = poolFalse(events);
    const wait = vi.fn(async () => {});

    const r = await runBeforeSend(
      argsShift(pool, {
        esperaForaDoLock: wait,
        send: async () => {
          events.push('send');
          return { kind: 'sent', idempotencyKey: 'k', messageId: 'm1' };
        },
      }),
    );

    expect(r.status).toBe('sent');

    expect(wait).toHaveBeenCalledTimes(1);


    expect(events[0]).toBe('connect');
    expect(events).toEqual(['connect', 'begin', 'lock', 'send', 'commit']);
  });

  it('the begin→commit window does not contain the wait: the possession becomes less than the pause', async () => {
    const events: Events = [];
    const { pool, client, cru: raw } = poolFalse(events);
    const WAIT_MS = 40;
    let ownershipStart = 0;
    let ownershipEnd = 0;
    let waitFinishedIn = 0;

    const original = client.query;
    client.query = vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (s === 'begin') ownershipStart = clock();
      if (s === 'commit') ownershipEnd = clock();
      return original(sql);
    }) as unknown as typeof client.query;
    const connected = raw.connect;

    const r = await runBeforeSend(
      argsShift(pool, {
        esperaForaDoLock: async () => {

          await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
          waitFinishedIn = clock();
        },
        send: async () => ({ kind: 'sent', idempotencyKey: 'k', messageId: 'm2' }),
      }),
    );

    expect(r.status).toBe('sent');
    expect(waitFinishedIn).toBeGreaterThan(0);
    expect(connected).toHaveBeenCalledTimes(1);
    expect(ownershipStart).toBeGreaterThan(0);
    expect(ownershipEnd).toBeGreaterThan(0);
    expect(waitFinishedIn).toBeLessThanOrEqual(ownershipStart);
    expect(ownershipEnd - ownershipStart).toBeLessThan(WAIT_MS);
  });

  it('without the hook, nothing changes for the other guardrail callers', async () => {
    const events: Events = [];
    const { pool } = poolFalse(events);

    const r = await runBeforeSend(
      argsShift(pool, {
        send: async () => {
          events.push('send');
          return { kind: 'sent', idempotencyKey: 'k', messageId: 'm3' };
        },
      }),
    );

    expect(r.status).toBe('sent');
    expect(events).toEqual(['connect', 'begin', 'lock', 'send', 'commit']);
  });
});
