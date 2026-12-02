import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type pg from 'pg';
import type { ToolSet } from 'ai';
import { describe, expect, it, vi } from 'vitest';

import { emOrdemDeEscrita } from '@/lib/agent-engine/agent/fila-de-envio';
import {
  runBeforeSend,
  type RunBeforeSendArgs,
} from '@/lib/agent-engine/guardrails/before-send';
import type { Queryable } from '@/lib/agent-engine/queue/queue';
import type { CurrentServiceBoundary } from '@/lib/atendimento/fronteira';
import { guardServiceTools, withServiceBoundary } from '@/lib/atendimento/fronteira-server';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const boundary: CurrentServiceBoundary = {
  organization_id: 'org',
  contact_id: 'contact',
  conversation_id: 'conversation',
  service_revision: 1,
  demanda_id: 'demand',
  demanda_revision: 1,
  status: 'open',
  demanda_fechada_em: null,
};


function databaseOfBoundary(delaysMs: number[]): Queryable {
  let i = 0;
  return {
    query: async () => {
      await sleep(delaysMs[i++] ?? 0);
      return { rows: [boundary] };
    },
  } as unknown as Queryable;
}

function poolFalse(): pg.Pool {
  const client = { query: vi.fn(async () => ({ rows: [] })), release: vi.fn() };
  return {
    connect: vi.fn(async () => client),
    query: vi.fn().mockResolvedValue({ rows: [{ id: 'trace-1' }] }),
  } as unknown as pg.Pool;
}

function argsOfSend(pool: pg.Pool, extras: Partial<RunBeforeSendArgs>): RunBeforeSendArgs {
  return {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    jobId: '00000000-0000-4000-8000-000000000003',
    channelSessionId: '00000000-0000-4000-8000-000000000004',
    body: 'x',
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date('2026-11-08T21:13:00.000Z'),
    rng: () => 0,
    sleep: async () => {},
    gates: [],
    send: async () => ({ kind: 'sent', idempotencyKey: 'k', messageId: 'm' }),
    ...extras,
  };
}

function shift(options: { pausaMs?: number; cadeiaMs?: Record<string, number>; teto?: number } = {}) {
  const pool = poolFalse();
  const sent: string[] = [];
  let seq = 0;
  let alreadyWaitedHowHuman = false;
  const send_message = {
    inputSchema: {} as never,
    execute: async ({ body }: { body: string }) => {
      if (seq >= (options.teto ?? 10)) return { ok: false, error: { code: 'turn_send_limit' } };
      await sleep(options.cadeiaMs?.[body] ?? 0);
      const r = await runBeforeSend(
        argsOfSend(pool, {
          body,
          esperaForaDoLock: async () => {
            if (alreadyWaitedHowHuman) return;
            alreadyWaitedHowHuman = true;
            await sleep(options.pausaMs ?? 0);
          },
          send: async (endBody) => {
            seq += 1;
            sent.push(endBody);
            return { kind: 'sent', idempotencyKey: endBody, messageId: endBody };
          },
        }),
      );
      return { ok: r.status === 'sent' };
    },
  };
  return { tools: { send_message } as unknown as ToolSet, enviadas: sent };
}


function step(tools: ToolSet | undefined, corpos: string[]) {
  const execute = tools?.send_message?.execute;
  if (!execute) throw new Error('send_message sem execute');
  return Promise.all(corpos.map((body) => execute({ body }, {} as never)));
}

describe('One-step messages are output in the order the model wrote them', () => {
  it('the opening pays the human pause and still comes out first (the production case)', async () => {
    const { tools, enviadas: sent } = shift({ pausaMs: 40 });
    const corpos = [
      'Boa pergunta! Pelo nome, acho que você quis dizer Enterprise',
      'Mas pra 10.000 fotos/mês o Enterprise não compensa',
      'No seu volume, o Pro semestral é o que entrega mais',
    ];
    await step(emOrdemDeEscrita(tools), corpos);
    expect(sent).toEqual(corpos);
  });

  it('the slowest chain in the first call does not reverse the order', async () => {
    const { tools, enviadas: sent } = shift({ cadeiaMs: { '1': 30, '2': 0, '3': 10 } });
    await step(emOrdemDeEscrita(tools), ['1', '2', '3']);
    expect(sent).toEqual(['1', '2', '3']);
  });

  it('guarding the slower answer on the first call does not reverse the order', async () => {
    const { tools, enviadas: sent } = shift();

    const db = databaseOfBoundary([0, 40, 0, 10]);
    await withServiceBoundary(db, boundary, () =>
      step(guardServiceTools(emOrdemDeEscrita(tools)), ['1', '2', '3']),
    );
    expect(sent).toEqual(['1', '2', '3']);
  });

  it('the shift sending cap applies to parallel calls', async () => {
    const { tools, enviadas: sent } = shift({ teto: 2, cadeiaMs: { a: 10 } });
    const r = await step(emOrdemDeEscrita(tools), ['a', 'b', 'c']);
    expect(sent).toEqual(['a', 'b']);
    expect(r[2]).toMatchObject({ ok: false, error: { code: 'turn_send_limit' } });
  });

  it('the failed call releases the turn: the next one sends', async () => {
    const sent: string[] = [];
    const tools = emOrdemDeEscrita({
      send_message: {
        inputSchema: {} as never,
        execute: async ({ body }: { body: string }) => {
          await sleep(5);
          if (body === 'quebra') throw new Error('veto');
          sent.push(body);
          return { ok: true };
        },
      },
    } as unknown as ToolSet);
    const execute = tools.send_message!.execute!;
    const [a, b] = [execute({ body: 'quebra' }, {} as never), execute({ body: 'segue' }, {} as never)];
    await expect(a).rejects.toThrow('veto');
    await expect(b).resolves.toEqual({ ok: true });
    expect(sent).toEqual(['segue']);
  });

  it('text, catalog, model and human pass share the same queue', async () => {
    const output: string[] = [];
    const tool = (name: string, ms: number) => ({
      inputSchema: {} as never,
      execute: async () => {
        await sleep(ms);
        output.push(name);
        return { ok: true };
      },
    });
    const tools = emOrdemDeEscrita({
      send_message: tool('send_message', 30),
      present_catalog_items: tool('present_catalog_items', 0),
      send_template: tool('send_template', 20),
      request_human_handoff: tool('request_human_handoff', 0),
    } as unknown as ToolSet);
    await Promise.all(
      ['send_message', 'present_catalog_items', 'send_template', 'request_human_handoff'].map(
        (name) => tools[name]!.execute!({}, {} as never),
      ),
    );
    expect(output).toEqual(['send_message', 'present_catalog_items', 'send_template', 'request_human_handoff']);
  });

  it('call guard who refuses a call does not block the next one', async () => {
    const { tools, enviadas: sent } = shift();
    let query = 0;
    const db = {
      query: async () => {
        query += 1;
        await sleep(query === 2 ? 20 : 0);

        return { rows: [query === 2 ? { ...boundary, service_revision: 2 } : boundary] };
      },
    } as unknown as Queryable;

    const r = await withServiceBoundary(db, boundary, () => {
      const execute = guardServiceTools(emOrdemDeEscrita(tools))!.send_message!.execute!;
      return Promise.allSettled(['velha', 'nova'].map((body) => execute({ body }, {} as never)));
    });
    expect(r[0]).toMatchObject({ status: 'rejected' });
    expect(r[1]).toMatchObject({ status: 'fulfilled' });
    expect(sent).toEqual(['nova']);
  });

  it('tool that doesn\'t talk to the customer stays out of the queue', () => {
    const readContext = { inputSchema: {} as never, execute: async () => ({}) };
    const tools = emOrdemDeEscrita({ get_lead_context: readContext } as unknown as ToolSet);
    expect(tools.get_lead_context).toBe(readContext);
  });
});

describe('fence: shift queues tools outside all layers', () => {
  it('`emOrdemDeEscrita` wraps up the final set of tools for the shift', () => {
    const source = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');
    expect(source).toMatch(/const tools = emOrdemDeEscrita\(\s*envolverFerramentasComTraco\(/);
  });
});
