import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  runBeforeSend,
  type RunBeforeSendArgs,
} from '@/lib/agent-engine/guardrails/before-send';

type Eventos = string[];

/** Relógio monotônico: em `Date.now()` os ms empatam e a ordem (o contrato aqui) se perde. */
const relogio = (): number => performance.now();

/** Pool fake: registra a ORDEM dos eventos do guardrail. */
function poolFalso(eventos: Eventos) {
  const client = {
    query: vi.fn(async (sql: string): Promise<{ rows: unknown[] }> => {
      const s = String(sql).toLowerCase().trim();
      if (s.includes('pg_advisory_xact_lock')) eventos.push('lock');
      if (s === 'begin') eventos.push('begin');
      if (s === 'commit') eventos.push('commit');
      if (s === 'rollback') eventos.push('rollback');
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn(async () => {
      eventos.push('connect');
      return client;
    }),
    query: vi.fn().mockResolvedValue({ rows: [{ id: 'trace-1' }] }),
  };
  return { pool: pool as unknown as pg.Pool, client, cru: pool };
}

function argsDoTurno(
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

describe('a pausa humana é paga FORA da posse do lock do número (#654)', () => {
  it('a espera roda antes de o guardrail tomar conexão — nenhuma transação aberta', async () => {
    const eventos: Eventos = [];
    const { pool } = poolFalso(eventos);
    const espera = vi.fn(async () => {});

    const r = await runBeforeSend(
      argsDoTurno(pool, {
        esperaForaDoLock: espera,
        send: async () => {
          eventos.push('send');
          return { kind: 'sent', idempotencyKey: 'k', messageId: 'm1' };
        },
      }),
    );

    expect(r.status).toBe('sent');
    // O contrato do conserto: a espera existe, é paga uma vez por turno...
    expect(espera).toHaveBeenCalledTimes(1);
    // ...e é paga ANTES de qualquer contato com o banco. Sem isso ela volta a
    // acontecer com a transação aberta e o número fica em fila durante a pausa.
    expect(eventos[0]).toBe('connect');
    expect(eventos).toEqual(['connect', 'begin', 'lock', 'send', 'commit']);
  });

  it('a janela begin→commit não contém a espera: a posse fica menor que a pausa', async () => {
    const eventos: Eventos = [];
    const { pool, client, cru } = poolFalso(eventos);
    const ESPERA_MS = 40;
    let posseInicio = 0;
    let posseFim = 0;
    let esperaTerminouEm = 0;

    const original = client.query;
    client.query = vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase().trim();
      if (s === 'begin') posseInicio = relogio();
      if (s === 'commit') posseFim = relogio();
      return original(sql);
    }) as unknown as typeof client.query;
    const conectado = cru.connect;

    const r = await runBeforeSend(
      argsDoTurno(pool, {
        esperaForaDoLock: async () => {
          // Espera de verdade, curta: é o tempo que ANTES ficava em cima do lock.
          await new Promise((resolve) => setTimeout(resolve, ESPERA_MS));
          esperaTerminouEm = relogio();
        },
        send: async () => ({ kind: 'sent', idempotencyKey: 'k', messageId: 'm2' }),
      }),
    );

    expect(r.status).toBe('sent');
    expect(esperaTerminouEm).toBeGreaterThan(0);
    expect(conectado).toHaveBeenCalledTimes(1);
    expect(posseInicio).toBeGreaterThan(0);
    expect(posseFim).toBeGreaterThan(0);
    expect(esperaTerminouEm).toBeLessThanOrEqual(posseInicio);
    expect(posseFim - posseInicio).toBeLessThan(ESPERA_MS);
  });

  it('sem o gancho, nada muda para os outros chamadores do guardrail', async () => {
    const eventos: Eventos = [];
    const { pool } = poolFalso(eventos);

    const r = await runBeforeSend(
      argsDoTurno(pool, {
        send: async () => {
          eventos.push('send');
          return { kind: 'sent', idempotencyKey: 'k', messageId: 'm3' };
        },
      }),
    );

    expect(r.status).toBe('sent');
    expect(eventos).toEqual(['connect', 'begin', 'lock', 'send', 'commit']);
  });
});
