import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { composeSystemPrompt, entradaVigente, entradasVigentes, loadOrgMemory, renderOrgMemory } from './org-memory';

function poolSeq(responses: Array<{ rows: unknown[] }>): pg.Pool {
  const query = vi.fn();
  for (const r of responses) query.mockResolvedValueOnce(r);
  return { query } as unknown as pg.Pool;
}

const row = (id: string, valid_until: string | null, timeZone: string | null = 'America/Sao_Paulo') => ({
  id,
  title: `título ${id}`,
  body: `corpo ${id}`,
  valid_until,
  fuso: timeZone,
});

describe('loadOrgMemory', () => {
  it('resolves doc by pointer and active entries in stable order', async () => {
    const pool = poolSeq([
      { rows: [{ content: 'Regras da org.' }] },
      { rows: [{ id: 'e1', title: 'Hours', body: 'Atendemos 8h-18h.', valid_until: null, fuso: null }] },
    ]);
    const mem = await loadOrgMemory(pool, 'org1');
    expect(mem).toEqual({
      content: 'Regras da org.',
      entries: [{ id: 'e1', title: 'Hours', body: 'Atendemos 8h-18h.', valid_until: null }],
    });
  });

  it('organization without memory: null content and empty entries', async () => {
    const mem = await loadOrgMemory(poolSeq([{ rows: [] }, { rows: [] }]), 'org1');
    expect(mem).toEqual({ content: null, entries: [] });
  });

  it('excludes expired entries: last week\'s schedule does not enter the prompt', async () => {
    const pool = poolSeq([
      { rows: [] },
      { rows: [row('programacao-vencida', '2026-10-19'), row('programacao-da-semana', '2026-10-26')] },
    ]);

    const memory = await loadOrgMemory(pool, 'org1', { agora: new Date('2026-10-27T02:00:00.000Z') });

    expect(memory.entries.map((e) => e.id)).toEqual(['programacao-da-semana']);
    const block = renderOrgMemory(memory);
    expect(block).toContain('programacao-da-semana');
    expect(block).not.toContain('programacao-vencida');
  });

  it('evaluates deadlines in organization time, not UTC', async () => {
    const pool = poolSeq([{ rows: [] }, { rows: [row('vale-hoje', '2026-10-26', 'America/Sao_Paulo')] }]);

    const memoryLocal = await loadOrgMemory(pool, 'org1', { agora: new Date('2026-10-27T02:00:00.000Z') });

    expect(memoryLocal.entries.map((e) => e.id)).toEqual(['vale-hoje']);
  });

  it('missing organization time zone uses the product default without crashing', async () => {
    const pool = poolSeq([{ rows: [] }, { rows: [row('sem-fuso', '2026-10-31', null)] }]);

    const memoryLocal2 = await loadOrgMemory(pool, 'org1', { agora: new Date('2026-10-27T02:00:00.000Z') });

    expect(memoryLocal2.entries.map((e) => e.id)).toEqual(['sem-fuso']);
  });

  it('entries without deadlines, including all previous memory, still enter', async () => {
    const pool = poolSeq([
      { rows: [{ content: 'Política da casa.' }] },
      { rows: [row('antiga-1', null), row('antiga-2', null)] },
    ]);

    const memoryLocal3 = await loadOrgMemory(pool, 'org1', { agora: new Date('2026-10-27T02:00:00.000Z') });

    expect(memoryLocal3.entries.map((e) => e.id)).toEqual(['antiga-1', 'antiga-2']);
    expect(memoryLocal3.content).toBe('Política da casa.');
  });

  it('requests SQL dates as text: driver Date objects would distort calendar comparison', async () => {
    const query = vi.fn();
    query.mockResolvedValueOnce({ rows: [] });
    query.mockResolvedValueOnce({ rows: [] });
    await loadOrgMemory({ query } as unknown as pg.Pool, 'org1', { agora: new Date('2026-10-27T02:00:00.000Z') });

    const fromMemory = query.mock.calls.map((c) => String(c[0])).find((sql) => sql.includes('org_memory_entries'));
    expect(fromMemory).toBeDefined();
    expect(fromMemory).toContain("to_char(e.valid_until, 'YYYY-MM-DD')");
  });
});

describe('learning deadline (unit)', () => {
  const input = (id: string, valid_until: string | null) => ({ id, valid_until });

  it('no date means valid forever, matching all previous entries', () => {
    expect(entradaVigente(input('a', null), '2026-10-26')).toBe(true);
  });

  it('valid on the deadline itself', () => {
    expect(entradaVigente(input('a', '2026-10-26'), '2026-10-26')).toBe(true);
  });

  it('invalid the day after the deadline', () => {
    expect(entradaVigente(input('a', '2026-10-25'), '2026-10-26')).toBe(false);
  });

  it('filtering preserves order and all other fields', () => {
    const list = [input('a', null), input('b', '2026-10-19'), input('c', '2026-11-01')];
    expect(entradasVigentes(list, '2026-10-26').map((e) => e.id)).toEqual(['a', 'c']);
  });
});

describe('renderOrgMemory', () => {
  it('empty without doc or entries', () => {
    expect(renderOrgMemory({ content: null, entries: [] })).toBe('');
  });
  it('doc + entries produce a deterministic block', () => {
    const out = renderOrgMemory({
      content: 'Doc.',
      entries: [{ id: 'e1', title: 'T', body: 'B', valid_until: null }],
    });
    expect(out).toContain('=== organization memory (rules and learnings — they apply to EVERY conversation) ===');
    expect(out).toContain('Doc.');
    expect(out).toContain('- T: B');
  });
  it('deadline does NOT appear in model text; validity belongs to the engine, not speech', () => {
    const out = renderOrgMemory({
      content: null,
      entries: [{ id: 'e1', title: 'Schedule', body: 'Sexta: Fulano.', valid_until: '2026-10-30' }],
    });
    expect(out).toBe(
      [
        '=== organization memory (rules and learnings — they apply to EVERY conversation) ===',
        '--- aprendizados ---',
        '- Programação: Sexta: Fulano.',
      ].join('\n'),
    );
  });
});

describe('composeSystemPrompt', () => {
  it('order: playbook → memory → skill index; empty blocks leave no orphan separators', () => {
    expect(composeSystemPrompt({ playbookPrompt: 'P', orgMemoryBlock: '', skillIndex: '' })).toBe('P');
    const full = composeSystemPrompt({ playbookPrompt: 'P', orgMemoryBlock: 'M', skillIndex: 'S' });
    expect(full.indexOf('P')).toBeLessThan(full.indexOf('M'));
    expect(full.indexOf('M')).toBeLessThan(full.indexOf('S'));
    expect(full).toContain('=== skills (índice — o corpo carrega no turno quando a situação dispara) ===');
  });
});
