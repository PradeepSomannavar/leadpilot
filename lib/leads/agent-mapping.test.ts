import { describe, expect, it } from 'vitest';

import {
  diffParaUpdates,
  explicacaoDoPasso,
  validarMapeamento,
  EXPLICACAO_DO_PASSO,
  ROTULO_DO_PASSO,
} from './agent-mapping';
import { LEAD_STAGES } from '@/lib/agent-engine/agent/lead-state';

const stages = [
  { id: 'e1', name: 'New', is_won: false, is_lost: false, agent_stage_hint: null },
  { id: 'e2', name: 'Proposal', is_won: false, is_lost: false, agent_stage_hint: 'negotiating' },
  { id: 'e3', name: 'Closed', is_won: true, is_lost: false, agent_stage_hint: null },
  { id: 'e4', name: 'Lost', is_won: false, is_lost: true, agent_stage_hint: null },
];


const swappable = [
  { id: 'p1', name: 'Avaliação', is_won: false, is_lost: false, agent_stage_hint: 'qualified' },
  { id: 'p2', name: 'Proposal', is_won: false, is_lost: false, agent_stage_hint: 'qualifying' },
];

describe("validarMapeamento", () => {
  it("accepts step without stage: legitimate decision, not pending work", () => {
    const r = validarMapeamento({ new: 'e1', contacted: null }, stages);
    expect(r.ok).toBe(true);
  });

  it("rejects \"ganho\" pointing to non-won stage and names stage", () => {
    const r = validarMapeamento({ won: 'e2' }, stages);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/Proposal/);
  });

  it("rejects won stage receiving non-\"ganho\" step", () => {

    const r = validarMapeamento({ qualifying: 'e3' }, stages);
    expect(r.ok).toBe(false);
  });

  it("rejects same stage receiving two steps (database unique index)", () => {
    const r = validarMapeamento({ new: 'e1', contacted: 'e1' }, stages);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/New/);
  });

  it("rejects stage outside this pipeline", () => {
    const r = validarMapeamento({ new: 'etapa-de-outro-funil' }, stages);
    expect(r.ok).toBe(false);
  });



  it("rejects steps outside the seven-value CHECK vocabulary", () => {

    const r = validarMapeamento({ churned: 'e1' }, stages);
    expect(r.ok).toBe(false);
  });

  it("accepts canonical won/lost mapping", () => {


    const r = validarMapeamento({ won: 'e3', lost: 'e4' }, stages);
    expect(r.ok).toBe(true);
  });

  it("rejects \"perdido\" pointing to non-lost stage and names stage", () => {
    const r = validarMapeamento({ lost: 'e1' }, stages);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/New/);
  });

  it("rejects \"ganho\" on free stage: same rule without nearby conflict", () => {
    const r = validarMapeamento({ won: 'e1' }, stages);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/New/);
  });

  it("rejects lost stage receiving non-\"perdido\" step", () => {
    const r = validarMapeamento({ qualifying: 'e4' }, stages);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/Lost/);
  });

  it("rejects occupying stage already representing an unmentioned step", () => {


    const r = validarMapeamento({ negotiating: 'p1' }, swappable);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/Avaliação/);
    expect(r.ok === false && r.erros[0]).toMatch(/Qualified/);
  });

  it("accepts swap: released step is in input and configuration is preserved", () => {

    const r = validarMapeamento({ qualifying: 'p1', qualified: 'p2' }, swappable);
    expect(r.ok).toBe(true);
  });

  it("no error message leaks stage id: messages go directly to screen", () => {
    const errors = [
      validarMapeamento({ churned: 'e1' }, stages),
      validarMapeamento({ new: 'etapa-de-outro-funil' }, stages),
      validarMapeamento({ new: 'e1', contacted: 'e1' }, stages),
      validarMapeamento({ won: 'e1' }, stages),
      validarMapeamento({ lost: 'e1' }, stages),
      validarMapeamento({ qualifying: 'e3' }, stages),
      validarMapeamento({ qualifying: 'e4' }, stages),
      validarMapeamento({ negotiating: 'p1' }, swappable),
    ].flatMap((r) => (r.ok ? [] : r.erros));

    expect(errors).toHaveLength(8);

    expect(errors.join(' | ')).not.toMatch(/\b[ep]\d\b/);
  });
});

describe("diffParaUpdates", () => {
  it("only changes modified entries and clears removed mappings", () => {

    const ups = diffParaUpdates(stages, { negotiating: 'e1' });
    expect(ups).toEqual(
      expect.arrayContaining([
        { stageId: 'e2', hint: null },
        { stageId: 'e1', hint: 'negotiating' },
      ]),
    );
    expect(ups).toHaveLength(2);
  });

  it("identical map produces no updates", () => {
    expect(diffParaUpdates(stages, { negotiating: 'e2' })).toEqual([]);
  });



  it("clears stage when step is explicitly emptied", () => {
    expect(diffParaUpdates(stages, { negotiating: null })).toEqual([{ stageId: 'e2', hint: null }]);
  });

  it("does not touch unmentioned steps", () => {


    const withWon = [
      ...stages.slice(0, 3),
      { id: 'e5', name: 'Ganhou', is_won: true, is_lost: false, agent_stage_hint: 'won' },
    ];
    expect(diffParaUpdates(withWon, { negotiating: 'e1' })).toEqual(
      expect.not.arrayContaining([{ stageId: 'e5', hint: null }]),
    );
  });

  it("swap releases BOTH stages before occupying either", () => {
    const ups = diffParaUpdates(swappable, { qualifying: 'p1', qualified: 'p2' });
    expect(ups.slice(0, 2)).toEqual(
      expect.arrayContaining([
        { stageId: 'p1', hint: null },
        { stageId: 'p2', hint: null },
      ]),
    );
    expect(ups.slice(2)).toEqual(
      expect.arrayContaining([
        { stageId: 'p1', hint: 'qualifying' },
        { stageId: 'p2', hint: 'qualified' },
      ]),
    );
    expect(ups).toHaveLength(4);
  });

  it("clears BEFORE occupying: otherwise unique index rejects mid-swap", () => {


    const ups = diffParaUpdates(stages, { negotiating: 'e1' });
    expect(ups[0]).toEqual({ stageId: 'e2', hint: null });
  });
});

describe("step vocabulary", () => {
  it("every step has BOTH label and explanation", () => {
    for (const step of LEAD_STAGES) {
      expect(ROTULO_DO_PASSO[step], step).toBeTruthy();
      expect(EXPLICACAO_DO_PASSO[step], step).toBeTruthy();
    }
  });

  it("explanation is a sentence, not a repeated label", () => {

    for (const step of LEAD_STAGES) {
      expect(EXPLICACAO_DO_PASSO[step], step).not.toBe(ROTULO_DO_PASSO[step]);
      expect(EXPLICACAO_DO_PASSO[step].length, step).toBeGreaterThan(8);
    }
  });

  it("nonexistent step receives no invented message", () => {
    expect(explicacaoDoPasso("mql")).toBeNull();
  });
});
