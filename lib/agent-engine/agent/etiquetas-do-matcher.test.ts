import { describe, expect, it, vi } from 'vitest';

import type { Logger } from '../obs/logger';
import type { TurnPreview } from './preview';
import type { LoadedSkill } from './skills';
import { etiquetasParaOMatcher } from './etiquetas-do-matcher';

const skill = (name: string, matcher: LoadedSkill['matcher']): LoadedSkill => ({
  versionId: `v-${name}`,
  name,
  description: 'd',
  body: `corpo de ${name}`,
  matcher,
  manifest: [],
});

const withoutTag = [skill('frete', { any_keywords: ['frete'] })];
const withTag = [skill('prospec-odonto', { any_keywords: ['dentista'], any_tags: ['odonto'] })];

function poolWith(query: ReturnType<typeof vi.fn>) {
  return { query } as never;
}

function logFake() {
  return { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger & {
    warn: ReturnType<typeof vi.fn>;
  };
}

describe('etiquetasParaOMatcher', () => {
  it('(a) no skill with any_tags → does not query the database and returns []', async () => {
    const query = vi.fn();
    const out = await etiquetasParaOMatcher(poolWith(query), 'org-1', 'conv-1', withoutTag, undefined, logFake());
    expect(out).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('(b) preview → does not query the database, even for a skill requiring a tag', async () => {
    const query = vi.fn();
    const preview = {} as TurnPreview;
    const out = await etiquetasParaOMatcher(poolWith(query), 'org-1', 'conv-1', withTag, preview, logFake());
    expect(out).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('(c) skill with any_tags → queries by tenant and conversation, filters organization_id and returns tags', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ tags: ['odonto', 'vip'] }] });
    const out = await etiquetasParaOMatcher(poolWith(query), 'org-1', 'conv-1', withTag, undefined, logFake());

    expect(out).toEqual(['odonto', 'vip']);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['org-1', 'conv-1']);
    expect(sql).toContain('cv.organization_id = $1');
    expect(sql).toContain('c.organization_id = cv.organization_id');
  });

  it('(c1) reads only conversation and contact; deals do not enter selection', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ tags: ['odonto'] }] });
    await etiquetasParaOMatcher(poolWith(query), 'org-1', 'conv-1', withTag, undefined, logFake());
    expect((query.mock.calls[0] as [string, unknown[]])[0]).not.toContain('crm_leads');
  });

  it('(c2) row without tags (null) → []', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ tags: null }] });
    const out = await etiquetasParaOMatcher(poolWith(query), 'org-1', 'conv-1', withTag, undefined, logFake());
    expect(out).toEqual([]);
  });

  it('(d) query throws → returns [] and records log.warn', async () => {
    const query = vi.fn().mockRejectedValue(new Error('conexão caiu'));
    const log = logFake();
    const out = await etiquetasParaOMatcher(poolWith(query), 'org-1', 'conv-1', withTag, undefined, log);
    expect(out).toEqual([]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[1]).toEqual({ erro: 'conexão caiu' });
  });
});
