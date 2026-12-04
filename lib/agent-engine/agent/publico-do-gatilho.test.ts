import { describe, expect, it, vi } from 'vitest';

import {
  evaluateAudience,
  loadContactFacts,
  readTriggerAudience,
  matchesAudience,
  type ContactFacts,
  type AgentAudience,
} from './publico-do-gatilho';

const empty: ContactFacts = { etiquetas: [], funisAbertos: [] };

function audience(p: Partial<AgentAudience>): AgentAudience {
  return {
    incluirEtiquetas: [],
    excluirEtiquetas: [],
    incluirFunis: [],
    excluirFunis: [],
    incluirOrigens: [],
    excluirOrigens: [],
    ...p,
  };
}

describe('lerPublicoDoGatilho — defensive jsonb reading', () => {
  it('reads all six filters lists', () => {
    const p = readTriggerAudience({
      filters: {
        include_tags: ['Cliente Ativo'],
        exclude_tags: ['Blocked'],
        include_pipeline_ids: ['p1'],
        exclude_pipeline_ids: ['p2'],
        include_sources: ['whatsapp'],
        exclude_sources: ['prospecting'],
      },
    });
    expect(p).toEqual({
      incluirEtiquetas: ['Cliente Ativo'],
      excluirEtiquetas: ['Blocked'],
      incluirFunis: ['p1'],
      excluirFunis: ['p2'],
      incluirOrigens: ['whatsapp'],
      excluirOrigens: ['prospecting'],
    });
  });

  it('an origin list alone defines an audience, not "serves everyone"', () => {
    expect(readTriggerAudience({ filters: { exclude_sources: ['prospecting'] } })).toEqual(
      audience({ excluirOrigens: ['prospecting'] }),
    );
  });

  it.each([
    ['trigger_config nulo', null],
    ['sem filters', { events: ['message'] }],
    ['filters nulo', { filters: null }],
    ['filters vazio', { filters: {} }],
    ['listas vazias', { filters: { include_tags: [], exclude_tags: [] } }],
    ['lista que não é lista', { filters: { include_tags: 'cliente' } }],
    ['itens que não são texto', { filters: { include_tags: [1, null, true] } }],
  ])('%s ⇒ null, serving everyone as before', (_c, trigger) => {
    expect(readTriggerAudience(trigger)).toBeNull();
  });

  it('discards empty items, trims outer whitespace and deduplicates case-insensitively', () => {
    const p = readTriggerAudience({
      filters: { include_tags: ['  Cliente  ', '', 'cliente', 'VIP'] },
    });
    expect(p?.incluirEtiquetas).toEqual(['Client', 'VIP']);
  });

  it('a malformed list does not crash a valid list; fails open per list', () => {
    const p = readTriggerAudience({
      filters: { include_tags: 42, exclude_pipeline_ids: ['p1'] },
    });
    expect(p).toEqual(audience({ excluirFunis: ['p1'] }));
  });
});

describe('passaNoPublico — decision', () => {
  it('without lists, every contact passes', () => {
    expect(matchesAudience(audience({}), empty)).toBe(true);
  });

  it('include_tags: ONE listed tag suffices', () => {
    const p = audience({ incluirEtiquetas: ['cliente ativo', 'contrato'] });
    expect(matchesAudience(p, { etiquetas: ['contrato'], funisAbertos: [] })).toBe(true);
    expect(matchesAudience(p, { etiquetas: ['prospect'], funisAbertos: [] })).toBe(false);
  });

  it('tag matching is case-insensitive on both sides', () => {
    const p = audience({ incluirEtiquetas: ['Cliente Ativo'] });
    expect(matchesAudience(p, { etiquetas: ['cliente ativo'], funisAbertos: [] })).toBe(true);
  });

  it('EXCLUSION WINS over inclusion, the sales-agent case', () => {
    const sales = audience({
      incluirEtiquetas: ['prospect', 'cliente ativo'],
      excluirEtiquetas: ['cliente ativo'],
    });
    expect(
      matchesAudience(sales, { etiquetas: ['cliente ativo'], funisAbertos: [] }),
      'cliente com contrato não pode ser atendido pelo agente de vendas',
    ).toBe(false);
  });

  it('include_pipeline_ids: requires an OPEN deal in a listed pipeline', () => {
    const p = audience({ incluirFunis: ['funil-suporte'] });
    expect(matchesAudience(p, { etiquetas: [], funisAbertos: ['funil-suporte'] })).toBe(true);
    expect(
      matchesAudience(p, { etiquetas: [], funisAbertos: [] }),
      'quem ainda não tem card não entra em "só estes funis"',
    ).toBe(false);
    expect(matchesAudience(p, { etiquetas: [], funisAbertos: ['funil-vendas'] })).toBe(false);
  });

  it('exclude_pipeline_ids: contacts WITHOUT any card are NOT blocked', () => {
    const p = audience({ excluirFunis: ['funil-vendas'] });
    expect(
      matchesAudience(p, { etiquetas: [], funisAbertos: [] }),
      'o número novo, sem card, tem de passar por uma exclusão de funil',
    ).toBe(true);
    expect(matchesAudience(p, { etiquetas: [], funisAbertos: ['funil-vendas'] })).toBe(false);
  });

  it('AND between lists: matching tags does not waive the pipeline requirement', () => {
    const p = audience({ incluirEtiquetas: ['cliente'], incluirFunis: ['funil-suporte'] });
    expect(matchesAudience(p, { etiquetas: ['cliente'], funisAbertos: [] })).toBe(false);
    expect(matchesAudience(p, { etiquetas: ['cliente'], funisAbertos: ['funil-suporte'] })).toBe(true);
  });

  it('exclude_sources: excludes prospecting contacts but serves direct arrivals', () => {
    const customerService = audience({ excluirOrigens: ['prospecting'] });
    expect(
      matchesAudience(customerService, { etiquetas: [], funisAbertos: [], origem: 'prospecting' }),
      'a resposta a uma abordagem fica com o agente da prospecção',
    ).toBe(false);
    expect(matchesAudience(customerService, { etiquetas: [], funisAbertos: [], origem: 'whatsapp' })).toBe(true);
  });

  it('origin matching is case-insensitive on both sides', () => {
    const p = audience({ excluirOrigens: ['Prospecting'] });
    expect(matchesAudience(p, { etiquetas: [], funisAbertos: [], origem: 'PROSPECTING' })).toBe(false);
  });

  it('unknown origins pass exclusion but not "only these origins"', () => {
    expect(matchesAudience(audience({ excluirOrigens: ['prospecting'] }), empty)).toBe(true);
    expect(matchesAudience(audience({ excluirOrigens: ['prospecting'] }), { ...empty, origem: '  ' })).toBe(true);
    expect(matchesAudience(audience({ incluirOrigens: ['whatsapp'] }), empty)).toBe(false);
  });

  it('include_sources: ONE listed origin suffices', () => {
    const p = audience({ incluirOrigens: ['whatsapp', 'site'] });
    expect(matchesAudience(p, { ...empty, origem: 'site' })).toBe(true);
    expect(matchesAudience(p, { ...empty, origem: 'prospecting' })).toBe(false);
  });

  it('origin exclusion overrides tag inclusion', () => {
    const p = audience({ incluirEtiquetas: ['interessado'], excluirOrigens: ['prospecting'] });
    expect(matchesAudience(p, { etiquetas: ['interessado'], funisAbertos: [], origem: 'prospecting' })).toBe(false);
  });

  it('pipeline exclusion overrides tag inclusion', () => {
    const p = audience({ incluirEtiquetas: ['cliente'], excluirFunis: ['funil-vendas'] });
    expect(matchesAudience(p, { etiquetas: ['cliente'], funisAbertos: ['funil-vendas'] })).toBe(false);
  });
});

describe('avaliarPublico — decision WITH a reason', () => {
  it('empty audience passes without exclusion/inclusion rules', () => {
    expect(evaluateAudience(audience({}), empty)).toEqual({ passa: true, regra: 'passou', valor: null });
  });

  it('tag exclusion overrides inclusion and returns the declared TAG', () => {
    const salesLocal = audience({
      incluirEtiquetas: ['prospect', 'cliente ativo'],
      excluirEtiquetas: ['cliente ativo'],
    });
    expect(evaluateAudience(salesLocal, { etiquetas: ['Cliente Ativo'], funisAbertos: [] })).toEqual({
      passa: false,
      regra: 'barrado_por_etiqueta_excluida',
      valor: 'cliente ativo',
    });
  });

  it('pipeline exclusion returns the declared PIPELINE', () => {
    const p = audience({ excluirFunis: ['funil-vendas'] });
    expect(evaluateAudience(p, { etiquetas: [], funisAbertos: ['funil-vendas'] })).toEqual({
      passa: false,
      regra: 'barrado_por_funil_excluido',
      valor: 'funil-vendas',
    });
  });

  it('unmet tag inclusion blocks without a value; no contact data matched', () => {
    const p = audience({ incluirEtiquetas: ['cliente ativo'] });
    expect(evaluateAudience(p, { etiquetas: ['prospect'], funisAbertos: [] })).toEqual({
      passa: false,
      regra: 'barrado_por_etiqueta_exigida',
      valor: null,
    });
  });

  it('unmet pipeline inclusion blocks without a value', () => {
    const p = audience({ incluirFunis: ['funil-contrato'] });
    expect(evaluateAudience(p, { etiquetas: [], funisAbertos: ['funil-vendas'] })).toEqual({
      passa: false,
      regra: 'barrado_por_funil_exigido',
      valor: null,
    });
  });

  it('origin exclusion returns the declared ORIGIN', () => {
    const p = audience({ excluirOrigens: ['prospecting'] });
    expect(evaluateAudience(p, { ...empty, origem: 'Prospecting' })).toEqual({
      passa: false,
      regra: 'barrado_por_origem_excluida',
      valor: 'prospecting',
    });
  });

  it('unmet origin inclusion blocks without a value', () => {
    const p = audience({ incluirOrigens: ['whatsapp'] });
    expect(evaluateAudience(p, { ...empty, origem: 'prospecting' })).toEqual({
      passa: false,
      regra: 'barrado_por_origem_exigida',
      valor: null,
    });
  });

  it('AGREEMENT: throughout the matrix, `passaNoPublico` == `avaliarPublico().passa`', () => {
    const audiences = [
      audience({}),
      audience({ incluirEtiquetas: ['cliente'] }),
      audience({ excluirEtiquetas: ['cliente'] }),
      audience({ incluirEtiquetas: ['cliente'], excluirEtiquetas: ['cliente'] }),
      audience({ incluirFunis: ['p1'], excluirEtiquetas: ['cliente'] }),
      audience({ incluirEtiquetas: ['cliente'], incluirFunis: ['p1'], excluirFunis: ['p2'] }),
      audience({ excluirFunis: ['p1'], incluirFunis: ['p1'] }),
      audience({ excluirOrigens: ['prospecting'] }),
      audience({ incluirOrigens: ['whatsapp'], excluirEtiquetas: ['cliente'] }),
      audience({ incluirOrigens: ['prospecting'], excluirOrigens: ['prospecting'] }),
    ];
    const facts: ContactFacts[] = [
      { etiquetas: [], funisAbertos: [] },
      { etiquetas: [], funisAbertos: [], origem: 'prospecting' },
      { etiquetas: ['cliente'], funisAbertos: ['p1'], origem: 'WhatsApp' },
      { etiquetas: ['outro'], funisAbertos: [], origem: null },
      { etiquetas: ['cliente'], funisAbertos: [] },
      { etiquetas: ['CLIENTE'], funisAbertos: ['p1'] },
      { etiquetas: ['outro'], funisAbertos: ['p1', 'p2'] },
      { etiquetas: ['outro'], funisAbertos: ['p3'] },
    ];
    for (const p of audiences) {
      for (const f of facts) {
        expect(matchesAudience(p, f), `${JSON.stringify(p)} × ${JSON.stringify(f)}`).toBe(evaluateAudience(p, f).passa);
      }
    }
  });
});

describe('carregarFatosDoContato — one query with an organization filter', () => {
  it('reads record tags and origin plus pipelines of OPEN deals', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ tags: ['VIP'], source: 'prospecting', funis: ['p1', 'p2'] }] });
    const factsLocal = await loadContactFacts({ query } as never, 'org1', 'contato1');
    expect(factsLocal).toEqual({ etiquetas: ['VIP'], funisAbertos: ['p1', 'p2'], origem: 'prospecting' });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['org1', 'contato1']);
    expect(sql).toMatch(/c\.organization_id\s*=\s*\$1/);
    expect(sql, "só negócio aberto conta como 'estar no funil'").toMatch(/status\s*=\s*'open'/);
  });

  it('missing contact returns empty facts, not an error', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await expect(loadContactFacts({ query } as never, 'org1', 'sumiu')).resolves.toEqual({
      etiquetas: [],
      funisAbertos: [],
      origem: null,
    });
  });

  it('database errors PROPAGATE so the caller lets the queue retry', async () => {
    const query = vi.fn().mockRejectedValue(new Error('db fora do ar'));
    await expect(loadContactFacts({ query } as never, 'org1', 'c1')).rejects.toThrow(
      'db fora do ar',
    );
  });
});
