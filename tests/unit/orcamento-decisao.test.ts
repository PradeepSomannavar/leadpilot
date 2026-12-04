import { describe, expect, it } from 'vitest';

import {
  decideBudget,
  MIN_CAP_CENTS,
  EXEMPT_PURPOSES,
  type BudgetInput,
} from '@/lib/agent-engine/edge/llm/orcamento';

const NOW = new Date('2026-08-14T12:00:00.000Z');
const YESTERDAY = new Date('2026-08-13T12:00:00.000Z');
const TOMORROW = new Date('2026-08-15T12:00:00.000Z');

const BLOCKS: BudgetInput = {
  modo: 'bloquear',
  tetoCents: 5_000,
  gastoCents: 5_000,
  efetivoEm: YESTERDAY,
  agora: NOW,
  purpose: 'agent_turn',
  chave: 'on',
  limiarPct: 80,
  avisadoNesteMes: true,
};


function withValue(patch: Partial<BudgetInput>): BudgetInput {
  return { ...BLOCKS, ...patch };
}

function oneVariable(patch: Partial<BudgetInput>): BudgetInput {
  const keys = Object.keys(patch) as (keyof BudgetInput)[];
  expect(keys).toHaveLength(1);
  const key = keys[0];
  expect(key).toBeDefined();
  if (key !== undefined) {
    expect(patch[key]).not.toBe(BLOCKS[key]);
  }
  return withValue(patch);
}

describe('decideBudget — negative control', () => {
  it('blocks when the SIX conditions are met and spending has reached the ceiling', () => {
    expect(decideBudget(BLOCKS)).toEqual({ acao: 'bloquear', porque: 'teto_atingido' });
  });
});

describe('condition 1 — enforcement_mode', () => {
  it("'off' mode continues alone, even with spending 10× the ceiling", () => {
    expect(decideBudget(oneVariable({ modo: 'off' }))).toEqual({
      acao: 'seguir',
      porque: 'modo_desligado',
    });


    expect(decideBudget(withValue({ modo: 'off', gastoCents: 50_000 }))).toEqual({
      acao: 'seguir',
      porque: 'modo_desligado',
    });
  });

  it("'warn' mode never blocks — at most it warns, even with the expense of 10× the ceiling", () => {
    expect(decideBudget(oneVariable({ modo: 'avisar' })).acao).toBe('avisar_e_seguir');
    expect(decideBudget(withValue({ modo: 'avisar', gastoCents: 50_000 })).acao).toBe(
      'avisar_e_seguir',
    );
  });
});

describe('condition 2 — grace period (enforcement_effective_at)', () => {
  it('effectiveIn the future, it only warns: the protection has not yet started to take effect', () => {
    expect(decideBudget(oneVariable({ efetivoEm: TOMORROW })).acao).toBe('avisar_e_seguir');
  });

  it('effectiveIn null never wins — that\'s how the column is born, and null is not passed', () => {
    expect(decideBudget(oneVariable({ efetivoEm: null })).acao).toBe('avisar_e_seguir');
  });
});

describe('condition 3 — the ceiling must be a useful value', () => {
  it('ceiling 0 is "no limit", NEVER "blocks everything"', () => {
    expect(decideBudget(oneVariable({ tetoCents: 0 }))).toEqual({
      acao: 'seguir',
      porque: 'sem_teto',
    });
  });

  it('ceiling 0 with expense 0 follows — the perfect inversion of the old gate, where `spent < 0` is false on the first call', () => {
    expect(decideBudget(withValue({ tetoCents: 0, gastoCents: 0 }))).toEqual({
      acao: 'seguir',
      porque: 'sem_teto',
    });
  });

  it('ceiling below the $1.00 floor remains — it\'s a unit error, not a budget', () => {
    expect(decideBudget(oneVariable({ tetoCents: MIN_CAP_CENTS - 1 }))).toEqual({
      acao: 'seguir',
      porque: 'teto_abaixo_do_piso',
    });
  });
});

describe('condition 4 — the emergency key only knows how to loosen', () => {
  it("'off' key shuts down the entire gate (the VPS operator's kill switch)", () => {
    expect(decideBudget(oneVariable({ chave: 'off' }))).toEqual({
      acao: 'seguir',
      porque: 'chave_de_emergencia',
    });
  });

  it("'warn' key downgrades blocking to warning", () => {
    expect(decideBudget(oneVariable({ chave: 'avisar' })).acao).toBe('avisar_e_seguir');
  });
});

describe('condition 5 — exempt purposes', () => {
  it.each(EXEMPT_PURPOSES)('purpose %s is never declined due to expense', (purpose) => {
    expect(decideBudget(oneVariable({ purpose }))).toEqual({
      acao: 'seguir',
      porque: 'purpose_isento',
    });
  });
});

describe('condition 6 — no one is blocked without being notified', () => {
  it('without warning this month, spending above the ceiling NOTICES and follows', () => {
    expect(decideBudget(oneVariable({ avisadoNesteMes: false }))).toEqual({
      acao: 'avisar_e_seguir',
      porque: 'primeiro_cruzamento',
    });
  });

  it('the jump from 79% to 101% between two calls also warns you before going silent', () => {

    expect(decideBudget(withValue({ gastoCents: 5_050, avisadoNesteMes: false }))).toEqual({
      acao: 'avisar_e_seguir',
      porque: 'primeiro_cruzamento',
    });
  });
});

describe('the range between the threshold and the ceiling', () => {
  it('spent above the threshold and below the ceiling warns and follows', () => {

    expect(decideBudget(oneVariable({ gastoCents: 4_500 }))).toEqual({
      acao: 'avisar_e_seguir',
      porque: 'limiar',
    });
  });

  it('spent below the threshold remains silent — the normal path of every call', () => {
    expect(decideBudget(oneVariable({ gastoCents: 3_999 }))).toEqual({
      acao: 'seguir',
      porque: 'abaixo_do_limiar',
    });
  });
});
