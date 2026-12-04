import { describe, expect, it, vi } from 'vitest';

import {
  MAX_CARACTERES_DE_NOME,
  MAX_CARACTERES_DOS_FATOS,
  MAX_ETAPAS_POR_FUNIL,
  MAX_ETIQUETAS_NO_CLASSIFICADOR,
  MAX_FUNIS_NO_CLASSIFICADOR,
  carregarFatosDoCrmDoContato,
  formatarFatosDoCrm,
  montarFatosDoCrm,
  normalizarNome,
  temFatosDoCrm,
} from './fatos-do-crm-do-contato';

describe('montarFatosDoCrm', () => {
  it('groups stages by pipeline without repeating pipelines for multiple open cards', () => {
    const facts = montarFatosDoCrm(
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
    const a = montarFatosDoCrm(
      [{ funil: 'Sales', etapa: 'Budget' }, { funil: 'Experiência', etapa: 'Pós-viagem' }],
      ['zebra', 'cliente', 'Client'],
    );
    const b = montarFatosDoCrm(
      [{ funil: 'Experiência', etapa: 'Pós-viagem' }, { funil: 'Sales', etapa: 'Budget' }],
      ['cliente', 'zebra'],
    );
    expect(a).toEqual(b);
    expect(a.funis.map((f) => f.funil)).toEqual(['Experiência', 'Sales']);
    expect(a.etiquetas).toEqual(['cliente', 'zebra']);
  });

  it('case-insensitive duplicate tags count once', () => {
    const factsLocal = montarFatosDoCrm([], ['Client', 'cliente ', 'VIAGEM']);
    expect(factsLocal.etiquetas).toEqual(['Client', 'VIAGEM']);
  });

  it('contact without an open deal returns EMPTY lists, not null or phantom text', () => {


    const factsLocal2 = montarFatosDoCrm([{ funil: null, etapa: null }], []);
    expect(factsLocal2).toEqual({ funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 });
    expect(temFatosDoCrm(factsLocal2)).toBe(false);
    expect(formatarFatosDoCrm(factsLocal2)).toBe('');
  });

  it('caps pipelines and stages per pipeline, counting omissions', () => {
    const deals = Array.from({ length: MAX_FUNIS_NO_CLASSIFICADOR + 2 }, (_, i) => ({
      funil: `Funil ${String(i + 1).padStart(2, '0')}`,
      etapa: `Etapa ${i}`,
    }));
    deals.push(...Array.from({ length: MAX_ETAPAS_POR_FUNIL + 3 }, (_, i) => ({ funil: 'Funil 01', etapa: `Extra ${i}` })));
    const factsLocal3 = montarFatosDoCrm(deals, []);
    expect(factsLocal3.funis).toHaveLength(MAX_FUNIS_NO_CLASSIFICADOR);
    expect(factsLocal3.funis[0]!.etapas).toHaveLength(MAX_ETAPAS_POR_FUNIL);
    expect(factsLocal3.funisOmitidos).toBe(2);
  });

  it('stages beyond the cap disappear silently; pipeline remains with no count or announcement', () => {
    const dealsLocal = Array.from({ length: MAX_ETAPAS_POR_FUNIL + 1 }, (_, i) => ({ funil: 'Sales', etapa: `Etapa ${i}` }));
    const factsLocal4 = montarFatosDoCrm(dealsLocal, []);
    expect(factsLocal4.funis).toEqual([{ funil: 'Sales', etapas: ['Etapa 0', 'Etapa 1'] }]);
    expect(factsLocal4.funisOmitidos).toBe(0);
    expect(formatarFatosDoCrm(factsLocal4)).toBe('- Pipeline "Sales", etapa "Etapa 0" / "Etapa 1": OPEN deal');
  });

  it('20 tags: only 8 enter and the rest are COUNTED', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `etiqueta-${String(i + 1).padStart(2, '0')}`);
    const factsLocal5 = montarFatosDoCrm([], twenty);
    expect(factsLocal5.etiquetas).toHaveLength(MAX_ETIQUETAS_NO_CLASSIFICADOR);
    expect(factsLocal5.etiquetasOmitidas).toBe(20 - MAX_ETIQUETAS_NO_CLASSIFICADOR);
    const text = formatarFatosDoCrm(factsLocal5);
    expect(text).toContain('12 etiqueta(s)');
    expect(text).not.toContain('etiqueta-20');
  });

  it('long or multiline configuration names do not break the block', () => {
    const factsLocal6 = montarFatosDoCrm([{ funil: 'Funil\ncom quebra', etapa: 'x'.repeat(200) }], []);
    expect(factsLocal6.funis[0]!.funil).toBe('Funil com quebra');
    expect(factsLocal6.funis[0]!.etapas[0]!.length).toBe(MAX_CARACTERES_DE_NOME);
    expect(factsLocal6.funis[0]!.etapas[0]!.endsWith('…')).toBe(true);
    expect(formatarFatosDoCrm(factsLocal6)).not.toContain('\n- Funil "Funil com quebra"'.repeat(2));
  });
});

describe('formatarFatosDoCrm', () => {
  it('block has one line per pipeline with its stage, plus a tag line', () => {
    const textLocal = formatarFatosDoCrm({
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
    const textLocal2 = formatarFatosDoCrm({ funis: [], etiquetas: ['lead-frio'], funisOmitidos: 0, etiquetasOmitidas: 0 });
    expect(textLocal2).toBe('- Contact\'s tags: lead-frio');
  });

  it('the entire block respects the character cap', () => {
    const dealsLocal2 = Array.from({ length: 30 }, (_, i) => ({
      funil: `Funil com nome bem comprido número ${i}`,
      etapa: `Etapa também comprida ${i}`,
    }));
    const textLocal3 = formatarFatosDoCrm(montarFatosDoCrm(dealsLocal2, Array.from({ length: 20 }, (_, i) => `tag-${i}`)));
    expect(textLocal3.length).toBeLessThanOrEqual(MAX_CARACTERES_DOS_FATOS);

    expect(textLocal3.split('\n').every((l) => l.startsWith('- '))).toBe(true);
  });

  it('normalizarNome returns empty for non-names', () => {
    expect(normalizarNome(null)).toBe('');
    expect(normalizarNome(42)).toBe('');
    expect(normalizarNome('   ')).toBe('');
    expect(normalizarNome(' Pós  viagem ')).toBe('Pós viagem');
  });

  it('masks phone numbers at the truncation boundary: scrub BEFORE cutting at 40', () => {


    const textLocal4 = 'Retornar ligação da cliente';
    const raw = `${textLocal4}x 11 98765-4321`;
    expect(raw.length).toBeGreaterThan(MAX_CARACTERES_DE_NOME);
    const name = normalizarNome(raw);
    expect(name).not.toContain('98765');
    expect(name).toContain('[PHONE]');
    expect(name.length).toBeLessThanOrEqual(MAX_CARACTERES_DE_NOME);
  });

  it('masks CPF and email in names; ordinary names remain unchanged', () => {
    expect(normalizarNome('cpf 123.456.789-09')).not.toContain('123.456.789-09');
    expect(normalizarNome('ana@exemplo.com')).toBe('[EMAIL]');
    expect(normalizarNome('Pós-viagem')).toBe('Pós-viagem');
    expect(normalizarNome('Funil 01')).toBe('Funil 01');
  });
});

describe('carregarFatosDoCrmDoContato', () => {
  function dbFake(rows: unknown[]) {
    const query = vi.fn().mockResolvedValue({ rows });
    return { query };
  }

  it('reads by organization and contact, and only OPEN deals', async () => {
    const factsLocal7 = montarFatosDoCrm([{ funil: 'Experiência', etapa: 'Pós-viagem' }], ['cliente']);
    const db = dbFake([{ tags: ['cliente'], funil: 'Experiência', etapa: 'Pós-viagem' }]);
    const read = await carregarFatosDoCrmDoContato(db as never, 'org-1', 'contato-1');
    expect(read.motivo).toBeNull();
    expect(read.fatos).toEqual(factsLocal7);
    const [sql, params] = db.query.mock.calls[0]! as [string, unknown[]];
    expect(params).toEqual(['org-1', 'contato-1']);
    expect(sql).toContain("l.status = 'open'");


    expect(sql.match(/organization_id/g)!.length).toBeGreaterThanOrEqual(4);
  });

  it('reads no PII: no card title or contact name/phone/email/document', async () => {
    const db = dbFake([{ tags: [], funil: null, etapa: null }]);
    await carregarFatosDoCrmDoContato(db as never, 'org-1', 'contato-1');
    const [sql] = db.query.mock.calls[0]! as [string, unknown[]];
    expect(sql).not.toMatch(/\btitle\b/);
    expect(sql).not.toMatch(/\b(phone|whatsapp|email|document|cpf|cnpj|value_cents)\b/);

    expect(sql).not.toMatch(/c\.name/);
  });

  it('missing contact becomes a reason with empty facts', async () => {
    const readLocal = await carregarFatosDoCrmDoContato(dbFake([]) as never, 'org-1', 'sumiu');
    expect(readLocal.motivo).toBe('contato_inexistente');
    expect(temFatosDoCrm(readLocal.fatos)).toBe(false);
  });

  it('query failure does NOT throw: returns a reason and the turn classifies as before', async () => {
    const db = { query: vi.fn().mockRejectedValue(new Error('timeout')) };
    const readLocal2 = await carregarFatosDoCrmDoContato(db as never, 'org-1', 'contato-1');
    expect(readLocal2.motivo).toBe('falha_na_leitura');
    expect(formatarFatosDoCrm(readLocal2.fatos)).toBe('');
  });

  it('unexpected driver tag format does not invent tags', async () => {
    const readLocal3 = await carregarFatosDoCrmDoContato(
      dbFake([{ tags: 'cliente, vip', funil: 'Sales', etapa: 'New' }]) as never,
      'org-1', 'contato-1',
    );
    expect(readLocal3.fatos.etiquetas).toEqual([]);
    expect(readLocal3.fatos.funis).toEqual([{ funil: 'Sales', etapas: ['New'] }]);
  });
});
