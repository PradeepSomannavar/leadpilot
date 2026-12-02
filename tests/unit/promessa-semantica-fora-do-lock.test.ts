import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  runBeforeSend,
  semanticPromiseGate,
  type Gate,
  type RunBeforeSendArgs,
} from '@/lib/agent-engine/guardrails/before-send';
import {
  memoizarPorCandidata,
  type PromiseClassification,
} from '@/lib/agent-engine/guardrails/promise/semantic';

type Events = string[];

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
  return { pool: pool as unknown as pg.Pool, cru: pool, client };
}

function args(pool: pg.Pool, extras: Partial<RunBeforeSendArgs> = {}): RunBeforeSendArgs {
  return {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    jobId: '00000000-0000-4000-8000-000000000003',
    channelSessionId: '00000000-0000-4000-8000-000000000004',
    body: 'Consigo te dar 50% de desconto hoje.',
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

const NOT_AND_PROMISE: PromiseClassification = {
  isPromise: false,
  suspectPhrase: null,
  prometeuRetornoHumano: false,
  retornoSoDoAssistente: false,
};

describe('semantic conference runs out of number lock possession', () => {
  it('classification ends before the guardrail takes connection', async () => {
    const events: Events = [];
    const { pool } = poolFalse(events);
    const r = await runBeforeSend(
      args(pool, {
        classifyPromiseSemantic: async () => {
          events.push('classificou');
          return NOT_AND_PROMISE;
        },
      }),
    );
    expect(r.status).toBe('sent');
    expect(events).toEqual(['classificou', 'connect', 'begin', 'lock', 'commit']);
  });

  it('runs ALONG with the human pause — the customer expects the greater of the two, not the sum', async () => {
    const events: Events = [];
    const { pool } = poolFalse(events);
    let releaseWait!: () => void;
    const wait = new Promise<void>((resolve) => (releaseWait = resolve));
    const send = runBeforeSend(
      args(pool, {
        esperaForaDoLock: async () => {
          events.push('espera:inicio');
          await wait;
          events.push('espera:fim');
        },
        classifyPromiseSemantic: async () => {
          events.push('classificou');
          return NOT_AND_PROMISE;
        },
      }),
    );

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).toEqual(['espera:inicio', 'classificou']);
    releaseWait();
    await send;
    expect(events.indexOf('connect')).toBeGreaterThan(events.indexOf('espera:fim'));
  });

  it('the verdict keeps coming in at the gates, and ranks the body AFTER the style', async () => {
    const events: Events = [];
    const { pool } = poolFalse(events);
    const sort = vi.fn(
      async (body: string): Promise<PromiseClassification> => ({
        isPromise: true,
        suspectPhrase: '50% de desconto',
        prometeuRetornoHumano: false,
        retornoSoDoAssistente: false,
      }),
    );
    const seen: unknown[] = [];
    const r = await runBeforeSend(
      args(pool, {
        classifyPromiseSemantic: sort,
        gates: [
          {
            name: 'espiao',
            evaluate: (ctx) => {
              seen.push(ctx.semanticPromise);
              return { pass: true };
            },
          } satisfies Gate,
        ],
      }),
    );
    expect(r.status).toBe('sent');
    expect(sort).toHaveBeenCalledWith('Consigo te dar 50% de desconto hoje.');
    expect(seen).toEqual([
      { isPromise: true, suspectPhrase: '50% de desconto', prometeuRetornoHumano: false, retornoSoDoAssistente: false },
    ]);
  });

  it('classifier failure rises WITHOUT opening connection or transaction', async () => {
    const events: Events = [];
    const { pool, cru: raw } = poolFalse(events);
    await expect(
      runBeforeSend(
        args(pool, {
          classifyPromiseSemantic: async () => {
            throw new Error('upstream 503');
          },
        }),
      ),
    ).rejects.toThrow('upstream 503');
    expect(raw.connect).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

describe('memoizeByCandidate — the same phrase is not paid twice in a shift', () => {
  it('fail-safe re-run with the same body reuses classification', async () => {
    const sort = vi.fn(async (cLocal: string): Promise<PromiseClassification> => NOT_AND_PROMISE);
    const memo = memoizarPorCandidata(sort);
    await memo('frase A');
    await memo('frase A');
    await memo('frase B');
    expect(sort.mock.calls.map((c) => c[0])).toEqual(['frase A', 'frase B']);
  });

  it('failure is not left in the memo — the next pass tries again', async () => {
    let time = 0;
    const memo = memoizarPorCandidata(async () => {
      time += 1;
      if (time === 1) throw new Error('upstream 503');
      return NOT_AND_PROMISE;
    });
    await expect(memo('frase')).rejects.toThrow('upstream 503');
    await expect(memo('frase')).resolves.toEqual(NOT_AND_PROMISE);
    expect(time).toBe(2);
  });
});

describe('memoizarByCandidata — new evidence invalidates the previous verdict', () => {
  it('the same sentence after the model queries the price is classified again', async () => {
    let evidencias: string[] = [];
    const sort = vi.fn(async (cLocal: string): Promise<PromiseClassification> => NOT_AND_PROMISE);
    const memo = memoizarPorCandidata(sort, () => JSON.stringify(evidencias));
    await memo('faço por R$ 90');
    await memo('faço por R$ 90');
    evidencias = ['catalogo:produto-1'];
    await memo('faço por R$ 90');
    expect(sort).toHaveBeenCalledTimes(2);
  });
});

describe('possession of the number does not contain the classifier (workbench of #2363)', () => {
  it('the begin→commit window does not contain the classifier time', async () => {
    const events: Events = [];
    const { pool, client } = poolFalse(events);
    const CLASSIFIER_MS = 40;
    let ownershipStart = 0;
    let ownershipEnd = 0;
    const original = client.query;
    client.query = vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (s === 'begin') ownershipStart = performance.now();
      if (s === 'commit') ownershipEnd = performance.now();
      return original(sql);
    }) as unknown as typeof client.query;

    const r = await runBeforeSend(
      args(pool, {
        classifyPromiseSemantic: async () => {
          await new Promise((resolve) => setTimeout(resolve, CLASSIFIER_MS));
          return NOT_AND_PROMISE;
        },
      }),
    );

    expect(r.status).toBe('sent');
    expect(ownershipStart).toBeGreaterThan(0);
    expect(ownershipEnd - ownershipStart).toBeLessThan(CLASSIFIER_MS);
  });

  it('judges the same body that goes to the canal', async () => {
    const { pool } = poolFalse([]);
    let julgado = '';
    let sent = '';
    await runBeforeSend(
      args(pool, {
        classifyPromiseSemantic: async (bodyLocal: string) => {
          julgado = bodyLocal;
          return NOT_AND_PROMISE;
        },
        send: async (bodyLocal: string) => {
          sent = bodyLocal;
          return { kind: 'sent', idempotencyKey: 'k', messageId: 'm1' };
        },
      }),
    );
    expect(julgado).toBe('Consigo te dar 50% de desconto hoje.');
    expect(sent).toBe(julgado);
  });

  it('the real semantic veto continues to block: without sending and with the transaction undone', async () => {
    const events: Events = [];
    const { pool } = poolFalse(events);
    const send = vi.fn(async () => ({ kind: 'sent' as const, idempotencyKey: 'k', messageId: 'm1' }));
    const r = await runBeforeSend(
      args(pool, {
        body: 'Pode deixar que eu faço de graça para você.',
        gates: [semanticPromiseGate],
        classifyPromiseSemantic: async () => ({
          ...NOT_AND_PROMISE,
          isPromise: true,
          suspectPhrase: 'faço de graça',
        }),
        send: send,
      }),
    );
    expect(r.status).toBe('vetoed');
    expect(send).not.toHaveBeenCalled();
    expect(events).toContain('rollback');
    expect(events).not.toContain('commit');
  });
});
