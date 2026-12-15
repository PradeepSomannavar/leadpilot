import { describe, expect, it, vi } from 'vitest';

import {
  MAX_NAME_CHARACTERS,
  MAX_FACT_CHARACTERS,
  MAX_STAGES_PER_PIPELINE,
  MAX_CLASSIFIER_LABELS,
  MAX_CLASSIFIER_PIPELINES,
  loadContactCrmFacts,
  formatCrmFacts,
  buildCrmFacts,
  normalizeName,
  hasCrmFacts,
} from './facts-of-contact-crm';

describe('montarFatosDoCrm', () => {
  it('groups stages by pipeline without repeating pipelines for multiple open cards', () => {
    const facts = buildCrmFacts(
      [
        { funil: 'Experiência', etapa: 'Pós-viagem' },
        { funil: 'Experiência', etapa: 'Pós-viagem' },
        { funil: 'Experiência', etapa: 'Fidelidade' },
      ],
      ['cliente'],
    );
    expect(facts.funis).toEqual([{ funil: 'Experiência', etapas: ['Fidelidade', 'Pós-viagem'] }]);
  });

  it('deterministic alphabetical order keeps the prompt independent of database order', () => {
    const a = buildCrmFacts(
      [{ funil: 'Sales', etapa: 'Budget' }, { funil: 'Experiência', etapa: 'Pós-viagem' }],
      ['zebra', 'cliente', 'Client'],
    );
    const b = buildCrmFacts(
      [{ funil: 'Experiência', etapa: 'Pós-viagem' }, { funil: 'Sales', etapa: 'Budget' }],
      ['cliente', 'zebra'],
    );
    expect(a).toEqual({ ...b, etiquetas: ['Client', 'cliente', 'zebra'] });
    expect(a.funis.map((f) => f.funil)).toEqual(['Experiência', 'Sales']);
    expect(b.etiquetas).toEqual(['cliente', 'zebra']);
    expect(a.etiquetas).toEqual(buildCrmFacts([], ['Client', 'cliente', 'zebra']).etiquetas);
  });

  it('case-insensitive duplicate tags count once', () => {
    const factsLocal = buildCrmFacts([], ['Client', 'cliente ', 'VIAGEM']);
    expect(factsLocal.etiquetas).toEqual(['Client', 'cliente', 'VIAGEM']);
    expect(buildCrmFacts([], ['Client', 'client ', 'VIAGEM']).etiquetas).toEqual(['Client', 'VIAGEM']);
  });

  it('contact without an open deal returns EMPTY lists, not null or phantom text', () => {


    const factsLocal2 = buildCrmFacts([{ funil: null, etapa: null }], []);
    expect(factsLocal2).toEqual({ funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 });
    expect(hasCrmFacts(factsLocal2)).toBe(false);
    expect(formatCrmFacts(factsLocal2)).toBe('');
  });

  it('caps pipelines and stages per pipeline, counting omissions', () => {
    const deals = Array.from({ length: MAX_CLASSIFIER_PIPELINES + 2 }, (_, i) => ({
      funil: `Funil ${String(i + 1).padStart(2, '0')}`,
      etapa: `Etapa ${i}`,
    }));
    deals.push(...Array.from({ length: MAX_STAGES_PER_PIPELINE + 3 }, (_, i) => ({ funil: 'Funil 01', etapa: `Extra ${i}` })));
    const factsLocal3 = buildCrmFacts(deals, []);
    expect(factsLocal3.funis).toHaveLength(MAX_CLASSIFIER_PIPELINES);
    expect(factsLocal3.funis[0]!.etapas).toHaveLength(MAX_STAGES_PER_PIPELINE);
    expect(factsLocal3.funisOmitidos).toBe(2);
  });

  it('stages beyond the cap disappear silently; pipeline remains with no count or announcement', () => {
    const dealsLocal = Array.from({ length: MAX_STAGES_PER_PIPELINE + 1 }, (_, i) => ({ funil: 'Sales', etapa: `Etapa ${i}` }));
    const factsLocal4 = buildCrmFacts(dealsLocal, []);
    expect(factsLocal4.funis).toEqual([{ funil: 'Sales', etapas: ['Etapa 0', 'Etapa 1'] }]);
    expect(factsLocal4.funisOmitidos).toBe(0);
    expect(formatCrmFacts(factsLocal4)).toBe('- Pipeline "Sales", etapa "Etapa 0" / "Etapa 1": OPEN deal');
  });

  it('20 tags: only 8 enter and the rest are COUNTED', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `etiqueta-${String(i + 1).padStart(2, '0')}`);
    const factsLocal5 = buildCrmFacts([], twenty);
    expect(factsLocal5.etiquetas).toHaveLength(MAX_CLASSIFIER_LABELS);
    expect(factsLocal5.etiquetasOmitidas).toBe(20 - MAX_CLASSIFIER_LABELS);
    const text = formatCrmFacts(factsLocal5);
    expect(text).toContain('12 etiqueta(s)');
    expect(text).not.toContain('etiqueta-20');
  });

  it('long or multiline configuration names do not break the block', () => {
    const factsLocal6 = buildCrmFacts([{ funil: 'Funil\ncom quebra', etapa: 'x'.repeat(200) }], []);
    expect(factsLocal6.funis[0]!.funil).toBe('Funil com quebra');
    expect(factsLocal6.funis[0]!.etapas[0]!.length).toBe(MAX_NAME_CHARACTERS);
    expect(factsLocal6.funis[0]!.etapas[0]!.endsWith('…')).toBe(true);
    expect(formatCrmFacts(factsLocal6)).not.toContain('\n- Funil "Funil com quebra"'.repeat(2));
  });
});

describe('formatarFatosDoCrm', () => {
  it('block has one line per pipeline with its stage, plus a tag line', () => {
    const textLocal = formatCrmFacts({
      funis: [{ funil: 'Experiência', etapas: ['Pós-viagem'] }],
      etiquetas: ['cliente'],
      funisOmitidos: 0,
      etiquetasOmitidas: 0,
    });
    expect(textLocal).toBe(
      ['- Pipeline "Experiência", etapa "Pós-viagem": OPEN deal', '- Contact\'s tags: cliente'].join('\n'),
    );
  });

  it('tags alone, without an open card, are also facts', () => {
    const textLocal2 = formatCrmFacts({ funis: [], etiquetas: ['lead-frio'], funisOmitidos: 0, etiquetasOmitidas: 0 });
    expect(textLocal2).toBe('- Contact\'s tags: lead-frio');
  });

  it('the entire block respects the character cap', () => {
    const dealsLocal2 = Array.from({ length: 30 }, (_, i) => ({
      funil: `Funil com nome bem comprido número ${i}`,
      etapa: `Etapa também comprida ${i}`,
    }));
    const textLocal3 = formatCrmFacts(buildCrmFacts(dealsLocal2, Array.from({ length: 20 }, (_, i) => `tag-${i}`)));
    expect(textLocal3.length).toBeLessThanOrEqual(MAX_FACT_CHARACTERS);

    expect(textLocal3.split('\n').every((l) => l.startsWith('- '))).toBe(true);
  });

  it('normalizarNome returns empty for non-names', () => {
    expect(normalizeName(null)).toBe('');
    expect(normalizeName(42)).toBe('');
    expect(normalizeName('   ')).toBe('');
    expect(normalizeName(' Pós  viagem ')).toBe('Pós viagem');
  });

  it('masks phone numbers at the truncation boundary: scrub BEFORE cutting at 40', () => {


    const textLocal4 = 'Retornar ligação da cliente';
    const raw = `${textLocal4}x 11 98765-4321`;
    expect(raw.length).toBeGreaterThan(MAX_NAME_CHARACTERS);
    const name = normalizeName(raw);
    expect(name).not.toContain('98765');
    expect(name).toContain('[PHONE]');
    expect(name.length).toBeLessThanOrEqual(MAX_NAME_CHARACTERS);
  });

  it('masks CPF and email in names; ordinary names remain unchanged', () => {
    expect(normalizeName('cpf 123.456.789-09')).not.toContain('123.456.789-09');
    expect(normalizeName('ana@exemplo.com')).toBe('[EMAIL]');
    expect(normalizeName('Pós-viagem')).toBe('Pós-viagem');
    expect(normalizeName('Funil 01')).toBe('Funil 01');
  });
});

describe('carregarFatosDoCrmDoContato', () => {
  function dbFake(rows: unknown[]) {
    const query = vi.fn().mockResolvedValue({ rows });
    return { query };
  }

  it('reads by organization and contact, and only OPEN deals', async () => {
    const factsLocal7 = buildCrmFacts([{ funil: 'Experiência', etapa: 'Pós-viagem' }], ['cliente']);
    const db = dbFake([{ tags: ['cliente'], funil: 'Experiência', etapa: 'Pós-viagem' }]);
    const read = await loadContactCrmFacts(db as never, 'org-1', 'contato-1');
    expect(read.motivo).toBeNull();
    expect(read.fatos).toEqual(factsLocal7);
    const [sql, params] = db.query.mock.calls[0]! as [string, unknown[]];
    expect(params).toEqual(['org-1', 'contato-1']);
    expect(sql).toContain("l.status = 'open'");


    expect(sql.match(/organization_id/g)!.length).toBeGreaterThanOrEqual(4);
  });

  it('reads no PII: no card title or contact name/phone/email/document', async () => {
    const db = dbFake([{ tags: [], funil: null, etapa: null }]);
    await loadContactCrmFacts(db as never, 'org-1', 'contato-1');
    const [sql] = db.query.mock.calls[0]! as [string, unknown[]];
    expect(sql).not.toMatch(/\btitle\b/);
    expect(sql).not.toMatch(/\b(phone|whatsapp|email|document|cpf|cnpj|value_cents)\b/);

    expect(sql).not.toMatch(/c\.name/);
  });

  it('missing contact becomes a reason with empty facts', async () => {
    const readLocal = await loadContactCrmFacts(dbFake([]) as never, 'org-1', 'sumiu');
    expect(readLocal.motivo).toBe('contato_inexistente');
    expect(hasCrmFacts(readLocal.fatos)).toBe(false);
  });

  it('query failure does NOT throw: returns a reason and the turn classifies as before', async () => {
    const db = { query: vi.fn().mockRejectedValue(new Error('timeout')) };
    const readLocal2 = await loadContactCrmFacts(db as never, 'org-1', 'contato-1');
    expect(readLocal2.motivo).toBe('falha_na_leitura');
    expect(formatCrmFacts(readLocal2.fatos)).toBe('');
  });

  it('unexpected driver tag format does not invent tags', async () => {
    const readLocal3 = await loadContactCrmFacts(
      dbFake([{ tags: 'cliente, vip', funil: 'Sales', etapa: 'New' }]) as never,
      'org-1', 'contato-1',
    );
    expect(readLocal3.fatos.etiquetas).toEqual([]);
    expect(readLocal3.fatos.funis).toEqual([{ funil: 'Sales', etapas: ['New'] }]);
  });
});
