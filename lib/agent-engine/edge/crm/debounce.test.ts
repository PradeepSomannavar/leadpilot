import { expect, it, vi } from 'vitest';
import type pg from 'pg';

import { decidirRajada, janelaDeRajada, debounceEfetivo, TETO_DEBOUNCE_MS } from './debounce';

const target = { organizationId: 'org1', contactId: 'contato1' };

const NOW = 1_700_000_000_000;


function fakePool(
  response: (sql: string) => { id: string; payload?: unknown }[],
  calls: string[] = [],
): pg.Pool {
  const query = vi.fn().mockImplementation((sql: string) => {
    calls.push(sql);
    return { rows: response(sql) };
  });
  return { query } as unknown as pg.Pool;
}

it("a message within the window joins the pending job without opening a new turn", async () => {
  const calls: string[] = [];
  const pool = fakePool(() => [{ id: 'job-pendente' }], calls);

  const decision = await decidirRajada(pool, target, 500, NOW);

  expect(decision).toEqual({ tipo: 'coalescido', jobId: 'job-pendente' });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain("kind = 'inbound_turn'");
});

it("without a future job, the window opens at now + debounceMs", async () => {
  const pool = fakePool(() => []);

  const decision = await decidirRajada(pool, target, 500, NOW);

  expect(decision).toEqual({ tipo: 'enfileirar', runAfter: new Date(NOW + 500) });
});

it("debounce 0 disables coalescing: immediate job and no query", async () => {
  const calls: string[] = [];
  const pool = fakePool(() => [{ id: 'nao-deveria-ser-lido' }], calls);

  const decision = await decidirRajada(pool, target, 0, NOW);

  expect(decision).toStrictEqual({ tipo: 'enfileirar', runAfter: undefined });
  expect(calls).toHaveLength(0);
});

it("a held job cannot accept a message: the query must exclude held_run_after", async () => {
  const calls: string[] = [];
  const pool = fakePool((sql) => (sql.includes('held_run_after') ? [] : [{ id: 'job-em-hold' }]), calls);

  const decision = await decidirRajada(pool, target, 500, NOW);

  expect(calls[0]).toContain('held_run_after');
  expect(decision).toEqual({ tipo: 'enfileirar', runAfter: new Date(NOW + 500) });
});


const OPENED_BY_WINDOW = {
  adiado_por_janela: { tipo: 'resposta', abertura: '2026-07-28T10:00:00.000Z', janela: '7h-22h' },
};

it("scenario A: reply window OPEN — the deferred job cannot accept the message and is marked for waking", async () => {
  const pool = fakePool(() => [{ id: 'job-adiado', payload: OPENED_BY_WINDOW }]);

  const decision = await decidirRajada(pool, target, 500, NOW, async () => true);


  expect(decision).toEqual({
    tipo: 'enfileirar',
    runAfter: new Date(NOW + 500),
    caronaRecusadaEm: 'job-adiado',
  });

  expect((decision as { caronaRecusadaEm?: string }).caronaRecusadaEm).toBe('job-adiado');
});

it("scenario B: window CLOSED — the deferred job keeps waiting and the message joins it (zero regression)", async () => {
  const pool = fakePool(() => [{ id: 'job-adiado', payload: OPENED_BY_WINDOW }]);

  const decision = await decidirRajada(pool, target, 500, NOW, async () => false);

  expect(decision).toEqual({ tipo: 'coalescido', jobId: 'job-adiado' });
});

it("a debounce job without the trace still accepts messages with the window open", async () => {
  const pool = fakePool(() => [{ id: 'job-de-debounce', payload: { conversation_id: 'c1' } }]);

  const decision = await decidirRajada(pool, target, 500, NOW, async () => true);


  expect(decision).toEqual({ tipo: 'coalescido', jobId: 'job-de-debounce' });
});

it("a job deferred by the SEND window does not change reply coalescing", async () => {
  const pool = fakePool(() => [
    {
      id: 'job-de-retomada',
      payload: { adiado_por_janela: { tipo: 'disparo', abertura: '2026-07-28T10:00:00.000Z', janela: '7h-22h' } },
    },
  ]);

  const decision = await decidirRajada(pool, target, 500, NOW, async () => true);

  expect(decision).toEqual({ tipo: 'coalescido', jobId: 'job-de-retomada' });
});

it("without the fifth argument (legacy caller), nothing changes: the deferred candidate still coalesces", async () => {
  const pool = fakePool(() => [{ id: 'job-adiado', payload: OPENED_BY_WINDOW }]);

  const decision = await decidirRajada(pool, target, 500, NOW);

  expect(decision).toEqual({ tipo: 'coalescido', jobId: 'job-adiado' });
});

it("janelaDeRajada: no debounce means no window; with debounce the window is now + window", () => {
  expect(janelaDeRajada(0, NOW)).toBeUndefined();
  expect(janelaDeRajada(750, NOW)?.getTime()).toBe(NOW + 750);
});


const ENV = 8_000;

it("debounceEfetivo: null uses the installation default (zero regression)", () => {
  expect(debounceEfetivo(null, ENV)).toBe(ENV);
  expect(debounceEfetivo(undefined, ENV)).toBe(ENV);
});

it("debounceEfetivo: a configured field overrides the default", () => {
  expect(debounceEfetivo(20_000, ENV)).toBe(20_000);
});

it("debounceEfetivo: 0 disables coalescing without inheriting or clamping", () => {
  expect(debounceEfetivo(0, ENV)).toBe(0);
});

it("debounceEfetivo: values ABOVE the 60s cap are clamped", () => {
  expect(TETO_DEBOUNCE_MS).toBe(60_000);
  expect(debounceEfetivo(60_000, ENV)).toBe(60_000);
  expect(debounceEfetivo(90_000, ENV)).toBe(60_000);
});

it("debounceEfetivo: a NEGATIVE dirty value clamps to 0 without breaking", () => {
  expect(debounceEfetivo(-5, ENV)).toBe(0);
});
