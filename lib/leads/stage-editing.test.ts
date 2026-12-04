import { describe, expect, it } from 'vitest';
import {
  validarNomeDeEtapa, slugDeNome, validarMarcacao, updatesDeMarcacao,
  posicaoEntre, validarArquivamento,
} from './stage-editing';

const stages = [
  { id: 'e1', name: 'New',     slug: 'novo',     position: 1000, is_won: false, is_lost: false, is_archived: false, agent_stage_hint: null },
  { id: 'e2', name: 'Proposal', slug: 'proposta', position: 2000, is_won: false, is_lost: false, is_archived: false, agent_stage_hint: 'negotiating' },
  { id: 'e3', name: 'Closed',  slug: 'fechado',  position: 3000, is_won: true,  is_lost: false, is_archived: false, agent_stage_hint: 'won' },
];

describe("validarNomeDeEtapa", () => {
  it("rejects empty and whitespace-only names", () => {
    expect(validarNomeDeEtapa('', stages, null).ok).toBe(false);
    expect(validarNomeDeEtapa('   ', stages, null).ok).toBe(false);
  });

  it("rejects duplicate name in pipeline and names it", () => {
    const r = validarNomeDeEtapa('Proposal', stages, null);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Proposal/);
  });

  it("accepts own name when renaming: no self-collision", () => {
    expect(validarNomeDeEtapa('Proposal', stages, 'e2').ok).toBe(true);
  });

  it("compares ignoring case and surrounding spaces: \"  Proposal \" collides", () => {

    expect(validarNomeDeEtapa('  Proposal ', stages, null).ok).toBe(false);
  });

  it("folds accents and inner spaces: \"Pos  Venda\" matches \"Pós venda\"", () => {


    const withPostSale = [...stages, { ...stages[0]!, id: 'e5', name: 'Pós venda', slug: 'pos_venda' }];
    expect(validarNomeDeEtapa('Pos  Venda', withPostSale, null).ok).toBe(false);
  });

  it("archived stage does not block name: it is not on board", () => {

    const withArchived = [...stages, { ...stages[1]!, id: 'e9', name: 'Antiga', slug: 'antiga', is_archived: true }];
    expect(validarNomeDeEtapa('Antiga', withArchived, null).ok).toBe(true);
  });
});

describe("slugDeNome", () => {
  it("generates stable hyphenated slug from name", () => {
    expect(slugDeNome('In negotiation')).toBe('in-negotiation');
    expect(slugDeNome('Pós-venda!')).toBe('pos-venda');
    expect(slugDeNome('Agendamento solicitado')).toBe('agendamento-solicitado');
    expect(slugDeNome('Chamar humano')).toBe('chamar-humano');
  });

  it("breaks slug collisions by adding suffix", () => {

    expect(slugDeNome('Pós venda', ['pos-venda'])).toBe('pos-venda-2');
  });

  it("never returns empty slug", () => {

    expect(slugDeNome('🎯').length).toBeGreaterThan(0);
  });

  it("respects database format — /^[a-z0-9_-]{2,40}$/", () => {

    const format = /^[a-z0-9_-]{2,40}$/;
    expect(slugDeNome('A')).toMatch(format);
    expect(slugDeNome('🎯')).toMatch(format);
    expect(slugDeNome('Aguardando confirmação do pagamento pela operadora do cartão')).toMatch(format);

    const long = slugDeNome('Aguardando confirmação do pagamento pela operadora do cartão');
    expect(slugDeNome('Aguardando confirmação do pagamento pela operadora do cartão', [long])).toMatch(format);
  });
});

describe("validarMarcacao", () => {
  it("rejects unmarking won stage representing \"cliente fechou\"", () => {

    const r = validarMarcacao(stages, 'e3', { is_won: false });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Closed/);
  });

  it("rejects marking stage as won when it represents another step", () => {
    const r = validarMarcacao(stages, 'e2', { is_won: true });
    expect(r.ok).toBe(false);
  });

  it("accepts moving won marking to free stage", () => {
    expect(validarMarcacao(stages, 'e1', { is_won: true }).ok).toBe(true);
  });

  it("rejects marking same stage as won AND lost", () => {
    expect(validarMarcacao(stages, 'e1', { is_won: true, is_lost: true }).ok).toBe(false);
  });

  it("rejects unmarking FRESH INSTALLATION won stage where nobody has hint", () => {
    const fresh = [
      { ...stages[0]!, id: 'p1', name: 'Aguardando pagamento', slug: 'aguardando_pagamento' },
      { ...stages[0]!, id: 'p2', name: 'Pago', slug: 'pago', is_won: true, agent_stage_hint: null },
    ];
    expect(validarMarcacao(fresh, 'p2', { is_won: false }).ok).toBe(false);
  });

  it("rejects unmarking LOST stage: mirror of won rule", () => {
    const withLost = [...stages, { ...stages[0]!, id: 'e4', name: 'Lost', slug: 'perdido', is_lost: true, agent_stage_hint: 'lost' }];
    expect(validarMarcacao(withLost, 'e4', { is_lost: false }).ok).toBe(false);
  });
});

describe("updatesDeMarcacao", () => {
  it("UNMARKS old before marking new: unique index is immediate", () => {
    const ups = updatesDeMarcacao(stages, 'e1', { is_won: true });
    expect(ups[0]).toEqual({ stageId: 'e3', patch: { is_won: false, agent_stage_hint: null } });
    expect(ups[1]).toEqual({ stageId: 'e1', patch: { is_won: true, agent_stage_hint: 'won' } });
    expect(ups).toHaveLength(2);
  });

  it("no update when marking already matches desired value", () => {
    expect(updatesDeMarcacao(stages, 'e3', { is_won: true })).toEqual([]);
  });

  it("moves LOST marking with same order and hint care", () => {
    const withLost = [...stages, { ...stages[0]!, id: 'e4', name: 'Lost', slug: 'perdido', is_lost: true, agent_stage_hint: 'lost' }];
    const ups = updatesDeMarcacao(withLost, 'e1', { is_lost: true });
    expect(ups[0]).toEqual({ stageId: 'e4', patch: { is_lost: false, agent_stage_hint: null } });
    expect(ups[1]).toEqual({ stageId: 'e1', patch: { is_lost: true, agent_stage_hint: 'lost' } });
  });

  it("unmarks LIVE won stage, not archived one: unique index ignores archived", () => {

    const withArchived = [
      { ...stages[2]!, id: 'e0', name: 'Ganho antigo', slug: 'ganho_antigo', is_archived: true, agent_stage_hint: null },
      ...stages,
    ];
    const ups = updatesDeMarcacao(withArchived, 'e1', { is_won: true });
    expect(ups.map((u) => u.stageId)).toEqual(['e3', 'e1']);
  });
});

describe("posicaoEntre", () => {
  it("returns midpoint between neighbors", () => {
    expect(posicaoEntre(1000, 2000)).toBe(1500);
  });

  it("accepts list endpoints", () => {
    expect(posicaoEntre(null, 1000)).toBeLessThan(1000);
    expect(posicaoEntre(3000, null)).toBeGreaterThan(3000);
  });
});

describe("validarArquivamento", () => {
  it("requires destination when stage has deals", () => {
    const r = validarArquivamento(stages, 'e2', { negocios: 7, destinoId: null });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/7/);
  });

  it("does not require destination for empty stage", () => {
    expect(validarArquivamento(stages, 'e2', { negocios: 0, destinoId: null }).ok).toBe(true);
  });

  it("rejects same-stage destination and explains why", () => {
    const r = validarArquivamento(stages, 'e2', { negocios: 3, destinoId: 'e2' });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/The deals in «Proposal» need to go to another stage, not to itself\./);
  });

  it("rejects destination outside pipeline", () => {
    const r = validarArquivamento(stages, 'e2', { negocios: 3, destinoId: 'e404' });
    expect(r.ok).toBe(false);
  });

  it("rejects moving deals to WON stage: configuration must not close deals", () => {


    const r = validarArquivamento(stages, 'e2', { negocios: 3, destinoId: 'e3' });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/sending the deals from «Proposal» there would close them\./);
  });

  it("rejects moving deals to LOST stage: database would raise 22023", () => {
    const withLost = [
      ...stages,
      { ...stages[0]!, id: 'e4', name: 'Lost', slug: 'perdido', is_lost: true },
    ];
    const r = validarArquivamento(withLost, 'e2', { negocios: 3, destinoId: 'e4' });
    expect(r.ok).toBe(false);


    expect(r.ok === false && r.erro).toMatch(/lost stage/);
  });

  it("accepts open destination within same pipeline", () => {
    expect(validarArquivamento(stages, 'e2', { negocios: 3, destinoId: 'e1' }).ok).toBe(true);
  });

  it("rejects archiving won stage: /leads/[id]/win does not filter archived", () => {


    const r = validarArquivamento(stages, 'e3', { negocios: 0, destinoId: null });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/won/);
  });

  it("rejects archiving LAST pipeline stage", () => {

    const only = [stages[0]!];
    expect(validarArquivamento(only, 'e1', { negocios: 0, destinoId: null }).ok).toBe(false);
  });
});
