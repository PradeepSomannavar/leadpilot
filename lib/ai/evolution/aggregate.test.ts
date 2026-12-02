import { describe, expect, it } from 'vitest';

import { aggregateEvolution, type EvolutionInput } from './aggregate';

const range = { from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-07-03T00:00:00Z') };

function base(): EvolutionInput {
  return {
    range,
    memoryEntries: [],
    proposalsApplied: [],
    skillInstalls: [],
    skillActivations: [],
    routerDecisions: [],
    knowledgeSearches: [],
    stageTransitions: [],
    costCents: 0,
    inboundCount: 0,
    handoffCount: 0,
    pipelines: [],
  };
}

describe('aggregateEvolution', () => {
  it("builds the learning timeline newest first", () => {
    const p = aggregateEvolution({
      ...base(),
      memoryEntries: [{ created_at: '2026-07-01T10:00:00Z', title: 'Nunca prometer prazo' }],
      proposalsApplied: [{ applied_at: '2026-07-03T09:00:00Z', type: 'playbook_bullet', content: 'Confirmar por escrito' }],
      skillInstalls: [{ updated_at: '2026-07-02T08:00:00Z', name: 'objecao-preco' }],
    });

    expect(p.learned.memory_entries).toBe(1);
    expect(p.learned.proposals_applied).toBe(1);
    expect(p.learned.skills_installed).toBe(1);
    expect(p.learned.timeline.map((t) => t.kind)).toEqual(['proposal', 'skill', 'memory']);
    expect(p.learned.timeline[0]!.day).toBe('2026-07-03');
  });

  it("daily series covers ALL interval days including empty ones", () => {
    const p = aggregateEvolution({
      ...base(),
      skillActivations: [{ created_at: '2026-07-02T12:00:00Z', skill_name: 'agendamento' }],
    });



    expect(p.activity.series.skill_activations).toEqual([
      { day: '2026-07-01', value: 0 },
      { day: '2026-07-02', value: 1 },
      { day: '2026-07-03', value: 0 },
    ]);
    expect(p.activity.by_skill).toEqual({ agendamento: 1 });
  });

  it("counts near misses only for no-hit searches whose best candidate is BELOW threshold", () => {
    const p = aggregateEvolution({
      ...base(),
      knowledgeSearches: [
        { created_at: '2026-07-01T10:00:00Z', hits: 0, top_score: 0.703, threshold: 0.72 },
        { created_at: '2026-07-01T11:00:00Z', hits: 0, top_score: 0.12, threshold: 0.72 },
        { created_at: '2026-07-01T12:00:00Z', hits: 3, top_score: 0.91, threshold: 0.72 },
        { created_at: '2026-07-01T13:00:00Z', hits: 0, top_score: null, threshold: 0.72 },  // base vazia
      ],
    });

    expect(p.gaps.knowledge_near_misses).toBe(1);
    expect(p.gaps.knowledge_empty).toBe(3);
  });

  it("a HUMAN-AGENT search is not a customer question or AI-agent query (#1877)", () => {
    const p = aggregateEvolution({
      ...base(),
      knowledgeSearches: [
        { created_at: '2026-07-01T10:00:00Z', hits: 0, top_score: 0.68, threshold: 0.72, author_kind: 'ai' },
        { created_at: '2026-07-01T11:00:00Z', hits: 0, top_score: 0.69, threshold: 0.72, author_kind: 'human' },
        { created_at: '2026-07-02T11:00:00Z', hits: 0, top_score: null, threshold: 0.4 }, // linha antiga, sem a coluna
      ],
    });

    expect(p.gaps.knowledge_empty).toBe(2);
    expect(p.gaps.knowledge_near_misses).toBe(1);
    expect(p.activity.series.knowledge_searches.map((d) => d.value)).toEqual([1, 1, 0]);
    expect(p.activity.series.knowledge_searches_equipe.map((d) => d.value)).toEqual([1, 0, 0]);
  });

  it("counts correctly when the driver returns numeric as STRING", () => {
    const p = aggregateEvolution({
      ...base(),
      knowledgeSearches: [

        { created_at: '2026-07-01T10:00:00Z', hits: 0, top_score: '0.703' as never, threshold: '0.72' as never },

        { created_at: '2026-07-01T11:00:00Z', hits: 0, top_score: '0.12' as never, threshold: '0.72' as never },
      ],
    });

    expect(p.gaps.knowledge_near_misses).toBe(1);
    expect(p.gaps.knowledge_empty).toBe(2);
  });

  it("does not count near misses ABOVE threshold or treat absent threshold as zero", () => {
    const p = aggregateEvolution({
      ...base(),
      knowledgeSearches: [
        { created_at: '2026-07-01T10:00:00Z', hits: 0, top_score: 0.9, threshold: 0.72 },
        { created_at: '2026-07-01T11:00:00Z', hits: 0, top_score: -0.05, threshold: null as never },
      ],
    });

    expect(p.gaps.knowledge_near_misses).toBe(0);
    expect(p.gaps.knowledge_empty).toBe(2);
  });

  it("sorts the timeline by TIME rather than source block within the same day", () => {
    const p = aggregateEvolution({
      ...base(),
      memoryEntries: [{ created_at: '2026-07-02T12:00:00Z', title: 'memoria-12h' }],
      proposalsApplied: [{ applied_at: '2026-07-02T08:00:00Z', type: 'playbook_bullet', content: 'proposta-8h' }],
      skillInstalls: [{ updated_at: '2026-07-02T23:00:00Z', name: 'skill-23h' }],
    });



    expect(p.learned.timeline.map((t) => t.title)).toEqual(['skill-23h', 'memoria-12h', 'proposta-8h']);
    expect(p.learned.timeline.map((t) => t.day)).toEqual(['2026-07-02', '2026-07-02', '2026-07-02']);
  });

  it("identifies agent steps with no receiving pipeline stage", () => {
    const p = aggregateEvolution({
      ...base(),
      pipelines: [
        { name: 'Sales', hints: ['new', 'contacted', 'won', 'lost'] },
        { name: 'Pós-venda', hints: ['new', 'contacted', 'qualifying', 'qualified', 'negotiating', 'won', 'lost'] },
      ],
    });



    expect(p.gaps.unmapped_agent_steps).toEqual([
      { pipeline_name: 'Sales', steps: ['qualifying', 'qualified', 'negotiating'] },
    ]);
  });

  it("handoff rate uses inbound conversations; zero inbound avoids division by zero", () => {
    const filled = aggregateEvolution({ ...base(), inboundCount: 200, handoffCount: 20 });
    expect(filled.outcome.handoff_rate).toBeCloseTo(0.1);

    const empty = aggregateEvolution({ ...base(), inboundCount: 0, handoffCount: 0 });
    expect(empty.outcome.handoff_rate).toBe(0);
  });

  it("counts wins and losses through agent-pipeline terminal transitions", () => {
    const p = aggregateEvolution({
      ...base(),
      stageTransitions: [
        { created_at: '2026-07-01T10:00:00Z', to_stage: 'won' },
        { created_at: '2026-07-02T10:00:00Z', to_stage: 'won' },
        { created_at: '2026-07-02T11:00:00Z', to_stage: 'lost' },
        { created_at: '2026-07-02T12:00:00Z', to_stage: 'qualifying' },
      ],
    });

    expect(p.outcome.won).toBe(2);
    expect(p.outcome.lost).toBe(1);
    expect(p.outcome.stage_transitions).toBe(4);
  });

  it("unmatched routing enters gaps rather than normal activity", () => {
    const p = aggregateEvolution({
      ...base(),
      routerDecisions: [
        { created_at: '2026-07-01T10:00:00Z', outcome: 'classified', intent_name: 'agendamento' },
        { created_at: '2026-07-01T11:00:00Z', outcome: 'no_match', intent_name: null },
        { created_at: '2026-07-01T12:00:00Z', outcome: 'classifier_failed', intent_name: null },
      ],
    });

    expect(p.activity.by_intent).toEqual({ agendamento: 1 });
    expect(p.gaps.router_no_match).toBe(1);
    expect(p.gaps.router_failed).toBe(1);
  });

  it("does not lose counts for a name colliding with an inherited Object key", () => {
    const p = aggregateEvolution({
      ...base(),
      skillActivations: [
        { created_at: '2026-07-02T12:00:00Z', skill_name: '__proto__' },
        { created_at: '2026-07-02T13:00:00Z', skill_name: 'constructor' },
        { created_at: '2026-07-02T14:00:00Z', skill_name: 'agendamento' },
      ],
    });

    expect(p.activity.by_skill['__proto__']).toBe(1);
    expect(p.activity.by_skill['constructor']).toBe(1);
    expect(p.activity.by_skill['agendamento']).toBe(1);
  });

  it("a number turn WITHOUT a router (null router_id) creates no router gap or activity (#4340)", () => {
    const p = aggregateEvolution({
      ...base(),
      routerDecisions: [

        { created_at: '2026-07-01T10:00:00Z', outcome: 'no_match', intent_name: null, router_id: 'router-1' },

        { created_at: '2026-07-01T11:00:00Z', outcome: 'no_match', intent_name: null, router_id: null },
        { created_at: '2026-07-01T12:00:00Z', outcome: 'no_match', intent_name: null, router_id: null },
        { created_at: '2026-07-02T09:00:00Z', outcome: 'no_match', intent_name: null, router_id: null },
      ],
    });

    expect(p.gaps.router_no_match).toBe(1);
    const total = p.activity.series.router_decisions.reduce((sum, day) => sum + day.value, 0);
    expect(total).toBe(1);
  });
});
