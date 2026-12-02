import { describe, expect, it, vi } from 'vitest';

import { buildFlowStepOpeningMessage } from './followup-turn';
import { TETO_DA_DESCRICAO, blocoDoNegocio, carregarBlocoDoNegocio, type NegocioDoFollowup } from './negocio-do-followup';



const CARD_FROM_PROJECT: NegocioDoFollowup = {
  title: 'Edvan',
  description:
    'Fiz a visita na obra dele\nsão 2 casas\nO Carlão é o Construtor e preciso falar com ele sobre o INSS da obra',
  stage_name: 'IA Começar o atendimento',
  custom_fields: {},
  pipeline_settings: { fields: [] },
};

describe('blocoDoNegocio: the deal card reaches the flow\'s AI turn', () => {
  it('includes card description and stage, missing in the measured case', () => {
    const block = blocoDoNegocio(CARD_FROM_PROJECT);
    expect(block).toContain('## This contact\'s deal (CRM card)');
    expect(block).toContain('Etapa atual: IA Começar o atendimento');
    expect(block).toContain('são 2 casas');
    expect(block).toContain('INSS da obra');
  });

  it('includes pipeline-declared DEAL fields with labels and readable values', () => {
    const blockLocal = blocoDoNegocio({
      ...CARD_FROM_PROJECT,
      custom_fields: { tipo: 'residencial', area_m2: 180, cpf_mestre: '000', visitado: true, planta: 'https://x/y.pdf', solto: 'z' },
      pipeline_settings: {
        fields: [
          { key: 'tipo', label: 'Tipo de obra', type: 'select', options: [{ value: 'residencial', label: 'Residencial' }] },
          { key: 'area_m2', label: 'Área (m²)', type: 'number' },
          { key: 'cpf_mestre', label: 'CPF', type: 'text', escopo: 'contato' },
          { key: 'visitado', label: 'Visita feita', type: 'boolean' },
          { key: 'planta', label: 'Planta', type: 'file' },
          { key: 'vazio', label: 'Deadline', type: 'text' },
        ],
      },
    });
    expect(blockLocal).toContain('Tipo de obra: Residencial');
    expect(blockLocal).toContain('Área (m²): 180');
    expect(blockLocal).toContain('Visita feita: Sim');

    expect(blockLocal).not.toContain('CPF');
    expect(blockLocal).not.toContain('Planta');
    expect(blockLocal).not.toContain('Deadline');
    expect(blockLocal).not.toContain('solto');
  });

  it('adds nothing without a deal or when the card only has a title', () => {
    expect(blocoDoNegocio(null)).toBe('');
    expect(
      blocoDoNegocio({ title: 'Edvan', description: '  ', stage_name: null, custom_fields: null, pipeline_settings: null }),
    ).toBe('');
  });

  it('truncates description at the cap and declares truncation', () => {
    const blockLocal2 = blocoDoNegocio({ ...CARD_FROM_PROJECT, description: 'a'.repeat(TETO_DA_DESCRICAO + 500) });
    expect(blockLocal2).toContain('… (description cut off)');
    expect(blockLocal2).not.toContain('a'.repeat(TETO_DA_DESCRICAO + 1));
  });
});

describe('carregarBlocoDoNegocio: an addition that never crashes the turn', () => {
  it('filters by job organization and contact', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [CARD_FROM_PROJECT] });
    const blockLocal3 = await carregarBlocoDoNegocio({ query } as never, 'org-1', 'contato-1');
    expect(blockLocal3).toContain('INSS da obra');
    expect(query.mock.calls[0]![0]).toMatch(/l\.organization_id = \$1 and l\.contact_id = \$2/);
    expect(query.mock.calls[0]![1]).toEqual(['org-1', 'contato-1']);
  });

  it('failed reads become an empty block and a log warning', async () => {
    const warn = vi.fn();
    const query = vi.fn().mockRejectedValue(new Error('conexão caiu'));
    expect(await carregarBlocoDoNegocio({ query } as never, 'org-1', 'contato-1', { warn })).toBe('');
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('buildFlowStepOpeningMessage: flow-step opening does not invent an agreement', () => {
  const open = (deal: string, hint?: string) =>
    buildFlowStepOpeningMessage('Agora são 17:43.', ['<ritual>'], deal, hint);

  it('does not tell the model it "havia combinado retornar"', () => {
    const text = open(blocoDoNegocio(CARD_FROM_PROJECT), 'Dê boas-vindas.');
    expect(text).not.toMatch(/havia combinado retornar/);
    expect(text).toMatch(/first contact/);
  });

  it('places the deal before step guidance, which remains last', () => {
    const textLocal = open(blocoDoNegocio(CARD_FROM_PROJECT), 'Dê boas-vindas.');
    const iDeal = textLocal.indexOf('## Negócio deste contato');
    const iHint = textLocal.indexOf('## Guidance for the flow step');
    expect(iDeal).toBeGreaterThan(textLocal.indexOf('<ritual>'));
    expect(iHint).toBeGreaterThan(iDeal);
    expect(textLocal.trimEnd().endsWith('Dê boas-vindas.')).toBe(true);
  });

  it('without deal or guidance, neither header appears', () => {
    const textLocal2 = open('');
    expect(textLocal2).not.toContain('## Negócio deste contato');
    expect(textLocal2).not.toContain('## Guidance for the flow step');
  });
});
