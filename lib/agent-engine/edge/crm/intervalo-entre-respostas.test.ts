import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import {
  intervaloEfetivo,
  runAfterComIntervalo,
  TETO_INTERVALO_ENTRE_RESPOSTAS_MS,
  ultimaRespostaDaIa,
} from './intervalo-entre-respostas';

const NOW = Date.parse('2026-11-03T12:00:00Z');
const inValue = (ms: number) => new Date(NOW + ms);

describe('intervaloEfetivo', () => {
  it("absent, null or invalid means no interval", () => {
    expect(intervaloEfetivo(null)).toBe(0);
    expect(intervaloEfetivo(undefined)).toBe(0);
    expect(intervaloEfetivo(Number.NaN)).toBe(0);
    expect(intervaloEfetivo(-5)).toBe(0);
  });

  it("respects the configured value and clamps at the 10 min cap", () => {
    expect(intervaloEfetivo(30_000)).toBe(30_000);
    expect(intervaloEfetivo(TETO_INTERVALO_ENTRE_RESPOSTAS_MS + 1)).toBe(TETO_INTERVALO_ENTRE_RESPOSTAS_MS);
    expect(intervaloEfetivo(10 ** 9)).toBe(600_000);
  });
});

describe('runAfterComIntervalo', () => {
  it("without an interval, nothing changes (zero regression)", () => {
    expect(runAfterComIntervalo(undefined, inValue(-1_000), 0, NOW)).toBeUndefined();
    const burst = inValue(8_000);
    expect(runAfterComIntervalo(burst, inValue(-1_000), 0, NOW)).toBe(burst);
  });

  it("AI has never replied in this conversation: nothing to defer", () => {
    expect(runAfterComIntervalo(undefined, null, 60_000, NOW)).toBeUndefined();
  });

  it("the interval has already elapsed: nothing to defer", () => {
    expect(runAfterComIntervalo(undefined, inValue(-61_000), 60_000, NOW)).toBeUndefined();
    const burst = inValue(8_000);
    expect(runAfterComIntervalo(burst, inValue(-61_000), 60_000, NOW)).toBe(burst);
  });

  it("a reply 20 s ago with a 60 s interval makes the turn wait 40 s", () => {
    expect(runAfterComIntervalo(undefined, inValue(-20_000), 60_000, NOW)?.getTime()).toBe(NOW + 40_000);
  });

  it("the interval overrides a shorter burst but never shortens a longer one", () => {
    expect(runAfterComIntervalo(inValue(8_000), inValue(-20_000), 60_000, NOW)?.getTime()).toBe(NOW + 40_000);
    const longerBurst = inValue(50_000);
    expect(runAfterComIntervalo(longerBurst, inValue(-20_000), 60_000, NOW)).toBe(longerBurst);
  });
});

describe('ultimaRespostaDaIa', () => {
  const poolWith = (rows: unknown[]) => ({ query: vi.fn().mockResolvedValue({ rows }) }) as unknown as pg.Pool;
  const target = { organizationId: 'org-1', conversationId: 'conv-1' };

  it("returns null when AI has never replied", async () => {
    expect(await ultimaRespostaDaIa(poolWith([{ em: null }]), target)).toBeNull();
    expect(await ultimaRespostaDaIa(poolWith([]), target)).toBeNull();
  });

  it("returns the last reply date and filters by organization, conversation, AI and nonfailure", async () => {
    const pool = poolWith([{ em: '2026-11-03T11:59:00.000Z' }]);
    const r = await ultimaRespostaDaIa(pool, target);
    expect(r?.toISOString()).toBe('2026-11-03T11:59:00.000Z');
    const [sql, params] = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['org-1', 'conv-1']);
    expect(sql).toMatch(/organization_id = \$1/);
    expect(sql).toMatch(/sent_via = 'ai'/);
    expect(sql).toMatch(/status <> 'failed'/);
  });
});
