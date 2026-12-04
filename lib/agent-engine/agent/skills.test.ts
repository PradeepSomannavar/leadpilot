import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  gatilhoDaAtivacao,
  loadSkills,
  matchSkills,
  recentInboundSignal,
  renderMatchedSkillBodies,
  skillMatcherSchema,
  skillsDoAgente,
  skillsPuxadasPeloRoteiro,
  type LoadedSkill,
} from './skills';

const skill = (name: string, matcher: LoadedSkill['matcher']): LoadedSkill => ({
  versionId: `v-${name}`,
  name,
  description: 'd',
  body: `corpo de ${name}`,
  matcher,
  manifest: [],
});

describe('loadSkills', () => {
  it('loadSkills exposes each skill\'s versionId', async () => {
    const rows = [{ organization_id: null, id: 'ver-1', name: 'frete', description: 'd', body: 'b', matcher: { any_keywords: ['frete'] } }];
    const db = { query: vi.fn().mockResolvedValue({ rows }) } as never;
    const skills = await loadSkills(db, 'org1');
    expect(skills[0]?.versionId).toBe('ver-1');
  });
});

describe('recentInboundSignal', () => {
  const msg = (direction: 'inbound' | 'outbound', body: string) => ({ direction, body, sent_at: '' });

  it('joins latest inbounds; context keeps the skill alive', () => {
    const signal = recentInboundSignal([
      msg('inbound', 'Cb 300'),
      msg('outbound', 'Tenho sim...'),
      msg('inbound', 'A 2025'),
    ]);
    expect(signal).toContain('Cb 300');
    expect(signal).toContain('A 2025');
  });

  it('ignores outbound and respects the window', () => {
    const signalLocal = recentInboundSignal(
      [msg('inbound', 'a'), msg('inbound', 'b'), msg('inbound', 'c')],
      2,
    );
    expect(signalLocal).not.toContain('a');
    expect(signalLocal).toContain('b');
    expect(signalLocal).toContain('c');
  });
});

describe('matchSkills — conversation or contact tags (any_tags)', () => {
  const prospecting = skill('prospec-odonto', { any_keywords: ['dentista'], any_tags: ['odonto'] });
  const shipping = skill('frete', { any_keywords: ['frete'] });

  it('matching tag loads the body even if the customer only says "Olá"', () => {
    const r = matchSkills([prospecting, shipping], 'Olá, boa tarde', ['odonto']);
    expect(r.matched.map((s) => s.name)).toEqual(['prospec-odonto']);
    expect(r.matched[0]?.body).toBe('corpo de prospec-odonto');
  });

  it('missing tag does not load the skill', () => {
    const r = matchSkills([prospecting], 'Olá, boa tarde', ['imobiliaria']);
    expect(r.matched).toEqual([]);
  });

  it('equality ignores case and accents; "Odonto" matches "odonto"', () => {
    const r = matchSkills([prospecting], 'Olá', ['Odonto']);
    expect(r.matched.map((s) => s.name)).toEqual(['prospec-odonto']);
  });

  it('equality, not substring: tag "odontologia" does not match "odonto"', () => {
    const r = matchSkills([prospecting], 'Olá', ['odontologia']);
    expect(r.matched).toEqual([]);
  });

  it('keywords still work without tags', () => {
    const r = matchSkills([prospecting, shipping], 'quanto custa o frete?');
    expect(r.matched.map((s) => s.name)).toEqual(['frete']);
  });

  it('empty signal with a tag matches; empty signal without a tag matches nothing', () => {
    expect(matchSkills([prospecting, shipping], '', ['odonto']).matched.map((s) => s.name)).toEqual(['prospec-odonto']);
    expect(matchSkills([prospecting, shipping], '   ').matched).toEqual([]);
  });

  it('empty signal produces no near-miss even when probe matches the tag', () => {
    const withProbe = skill('x', { any_keywords: ['y'], probe_keywords: ['odonto'] });
    const r = matchSkills([withProbe], '', ['odonto']);
    expect(r.missCandidates).toEqual([]);
  });

  it('skills without any_tags behave as before, even with turn tags', () => {
    const r = matchSkills([shipping], 'Olá', ['odonto']);
    expect(r.matched).toEqual([]);
    expect(r.missCandidates).toEqual([]);
  });

  it('calls without a third argument retain previous behavior', () => {
    const r = matchSkills([shipping], 'frete caro');
    expect(r.matched.map((s) => s.name)).toEqual(['frete']);
  });
});

describe('matchSkills — reason for each match (spec 27, slice 4)', () => {
  const prospectingLocal = skill('prospec-odonto', { any_keywords: ['dentista'], any_tags: ['odonto'] });
  const shippingLocal = skill('frete', { any_keywords: ['frete'] });
  const onlyTag = skill('so-etiqueta', { any_keywords: ['nunca-aparece'], any_tags: ['vip'] });

  it('entered through message keyword: `palavra` reason', () => {
    const r = matchSkills([shippingLocal], 'quanto custa o frete?');
    expect(r.motivos.get(shippingLocal)).toBe('palavra');
  });

  it('entered only through tag: `etiqueta` reason', () => {
    const r = matchSkills([onlyTag], 'Olá', ['vip']);
    expect(r.matched).toEqual([onlyTag]);
    expect(r.motivos.get(onlyTag)).toBe('etiqueta');
  });

  it('keyword AND tag match: `etiqueta` wins because telemetry needs the tag', () => {
    const r = matchSkills([prospectingLocal], 'quero um dentista', ['odonto']);
    expect(r.matched).toEqual([prospectingLocal]);
    expect(r.motivos.get(prospectingLocal)).toBe('etiqueta');
  });

  it('unmatched skills have no reason; `matched` retains its previous shape', () => {
    const r = matchSkills([prospectingLocal, shippingLocal], 'quanto custa o frete?');
    expect(r.matched).toEqual([shippingLocal]);
    expect(r.motivos.has(prospectingLocal)).toBe(false);
    expect([...r.motivos.keys()]).toEqual([shippingLocal]);
  });

  it('reason appears on the same `matched` object used by the engine to record', () => {
    const r = matchSkills([shippingLocal], 'frete');
    expect(r.motivos.get(r.matched[0]!)).toBe('palavra');
  });

  it('recorded trigger: `tag` for tag entry, `hard` for keyword or absent reason', () => {
    expect(gatilhoDaAtivacao('etiqueta')).toBe('tag');
    expect(gatilhoDaAtivacao('palavra')).toBe('hard');
    expect(gatilhoDaAtivacao(undefined)).toBe('hard');
  });
});

describe('skillMatcherSchema — any_tags', () => {
  it('accepts optional any_tags and rejects more than 20 tags', () => {
    expect(skillMatcherSchema.safeParse({ any_keywords: ['a'], any_tags: ['odonto'] }).success).toBe(true);
    expect(skillMatcherSchema.safeParse({ any_keywords: ['a'] }).success).toBe(true);
    const twenty = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const twentyOne = [...twenty, 'extra'];
    expect(skillMatcherSchema.safeParse({ any_keywords: ['a'], any_tags: twenty }).success).toBe(true);
    expect(skillMatcherSchema.safeParse({ any_keywords: ['a'], any_tags: twentyOne }).success).toBe(false);
  });

  it('#4458: skills without signals (matcher {}) pass and stay outside automatic routing', () => {
    expect(skillMatcherSchema.safeParse({}).success).toBe(true);

    expect(skillMatcherSchema.safeParse({ any_tags: ['odonto'] }).success).toBe(true);
  });

  it('#4458: declared empty lists or empty items do NOT pass; explicit error remains', () => {
    expect(skillMatcherSchema.safeParse({ any_keywords: [] }).success).toBe(false);
    expect(skillMatcherSchema.safeParse({ any_keywords: [''] }).success).toBe(false);
    expect(skillMatcherSchema.safeParse({ any_keywords: ['a'], any_tags: [''] }).success).toBe(false);
  });
});

describe('skills without matcher — explicit use only, never automatic routing (#4458)', () => {
  const withoutMatcher = skill('humanizer', {});

  it('neither keyword nor tag matches: turn does not inject the body automatically', () => {
    const r = matchSkills([withoutMatcher], 'reescreve esse texto, por favor', ['odonto']);
    expect(r.matched).toEqual([]);
    expect(r.missCandidates).toEqual([]);
    expect(renderMatchedSkillBodies(r.matched)).toBe('');
  });

  it('no near-miss either: without probe, does not pollute golden data', () => {
    const r = matchSkills([withoutMatcher], 'texto com cara de IA');
    expect(r.missCandidates).toEqual([]);
  });

  it('enters when the customer service script pulls the skill by name (explicit use)', () => {
    const pulled = skillsPuxadasPeloRoteiro([withoutMatcher], ['humanizer'], []);
    expect(pulled.map((s) => s.name)).toEqual(['humanizer']);
    expect(renderMatchedSkillBodies(pulled)).toContain('corpo de humanizer');
  });
});

describe('skillsDoAgente (per-agent skills, 9107)', () => {
  const all = [
    skill('agendamento', { any_keywords: ['horário'] }),
    skill('objecao-preco', { any_keywords: ['caro'] }),
    skill('visita', { any_keywords: ['visita'] }),
  ];

  it('null means all in the same order, matching previous behavior', () => {
    expect(skillsDoAgente(all, null).map((s) => s.name)).toEqual([
      'agendamento',
      'objecao-preco',
      'visita',
    ]);
  });

  it('a list means selected skills only, without reordering', () => {
    expect(skillsDoAgente(all, ['visita', 'agendamento']).map((s) => s.name)).toEqual([
      'agendamento',
      'visita',
    ]);
  });

  it('[] = none', () => {
    expect(skillsDoAgente(all, [])).toEqual([]);
  });

  it('nonexistent names neither throw nor return anything', () => {
    expect(skillsDoAgente(all, ['nao-existe'])).toEqual([]);
  });

  it('matching the filtered list does not inject skills outside it', () => {
    const ofAgent = skillsDoAgente(all, ['visita']);
    expect(matchSkills(ofAgent, 'achei caro, mas quero uma visita').matched.map((s) => s.name)).toEqual([
      'visita',
    ]);
  });

  it('script pulls a skill OUTSIDE the agent list', () => {
    const ofAgentLocal = skillsDoAgente(all, ['visita']);
    const matchedLocal = matchSkills(ofAgentLocal, 'quero uma visita').matched;
    expect(skillsPuxadasPeloRoteiro(all, ['objecao-preco'], matchedLocal).map((s) => s.name)).toEqual([
      'objecao-preco',
    ]);
  });

  it('script with an empty agent list still pulls its named skill', () => {
    expect(skillsPuxadasPeloRoteiro(all, ['agendamento'], []).map((s) => s.name)).toEqual(['agendamento']);
  });

  it('script: nonexistent names disappear and already-matched skills do not repeat', () => {
    const matchedLocal2 = matchSkills(all, 'quero uma visita').matched;
    expect(skillsPuxadasPeloRoteiro(all, ['visita', 'nao-existe'], matchedLocal2)).toEqual([]);
  });

  it('turn resolves script against organization skills, not agent skills', () => {
    const source = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');
    expect(source).toMatch(/skillsPuxadasPeloRoteiro\(skills, roteiro\?\.skills \?\? \[\], skillMatch\.matched\)/);
  });
});
