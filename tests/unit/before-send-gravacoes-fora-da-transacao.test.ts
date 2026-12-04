import type pg from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  runBeforeSend,
  type Gate,
  type RunBeforeSendArgs,
} from '@/lib/agent-engine/guardrails/before-send';


interface StateTransaction {
  aberta: boolean;
}

function customerWithTransaction(): { cliente: pg.PoolClient; estado: StateTransaction } {
  const state: StateTransaction = { aberta: false };
  const customer = {
    query: vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (s === 'begin') state.aberta = true;
      if (s === 'commit' || s === 'rollback') state.aberta = false;
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  };
  return { cliente: customer as unknown as pg.PoolClient, estado: state };
}

function poolAuditoriado(
  customer: pg.PoolClient,
  state: StateTransaction,
): { pool: pg.Pool; violacoes: string[]; escritas: string[] } {
  const violations: string[] = [];
  const writes: string[] = [];
  const pool = {
    connect: vi.fn(async () => customer),
    query: vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (/^(insert|update|delete)\b/.test(s)) {
        writes.push(s);
        if (state.aberta) violations.push(s);
      }
      if (s.includes('insert into before_send_traces'))
        return { rows: [{ id: 'trace-1' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
  };
  return { pool: pool as unknown as pg.Pool, violacoes: violations, escritas: writes };
}

function argsOfShift(pool: pg.Pool, extras: Partial<RunBeforeSendArgs> = {}): RunBeforeSendArgs {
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


function gateThatVeta(code: string): Gate {
  return { name: 'gate_de_teste', evaluate: () => ({ pass: false, code, reason: 'veto de teste' }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('#2426 · runBeforeSend does not write to the pool while the transaction is open', () => {
  it('sent path: the trace exits AFTER the commit, never during the transaction', async () => {
    const { cliente: customer, estado: state } = customerWithTransaction();
    const { pool, violacoes: violations, escritas: writes } = poolAuditoriado(customer, state);

    const r = await runBeforeSend(argsOfShift(pool));

    expect(r.status).toBe('sent');

    expect(violations, 'escrita pelo pool durante a transação aberta (#2426)').toEqual([]);

    expect(writes.some((s) => s.includes('insert into before_send_traces'))).toBe(true);
  });

  it('veto (LGPD): trace + timeline + escalation exit AFTER the rollback, never during the transaction', async () => {
    const { cliente: customer, estado: state } = customerWithTransaction();
    const { pool, violacoes: violations, escritas: writes } = poolAuditoriado(customer, state);

    const r = await runBeforeSend(
      argsOfShift(pool, { gates: [gateThatVeta('lgpd_anonymized')] }),
    );

    expect(r.status).toBe('vetoed');
    expect(violations, 'escrita pelo pool durante a transação aberta (#2426)').toEqual([]);

    expect(writes.some((s) => s.includes('insert into before_send_traces'))).toBe(true);
    expect(writes.some((s) => s.includes('insert into agent_inbox_items'))).toBe(true);
  });

  it('sending that ERROR: the audit is recorded after the rollback, without writing by the open transaction', async () => {
    const { cliente: customer, estado: state } = customerWithTransaction();
    const { pool, violacoes: violations, escritas: writes } = poolAuditoriado(customer, state);

    await expect(
      runBeforeSend(
        argsOfShift(pool, {
          send: async () => {
            throw new Error('transporte fora');
          },
        }),
      ),
    ).rejects.toThrow('transporte fora');

    expect(violations, 'escrita pelo pool durante a transação aberta (#2426)').toEqual([]);

    expect(writes.some((s) => s.includes('insert into before_send_traces'))).toBe(true);
  });
});
