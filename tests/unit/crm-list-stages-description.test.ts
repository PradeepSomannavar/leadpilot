import { describe, expect, it } from 'vitest';

import { corpo } from '@/lib/leads/stage-operations';
import { crmListStages } from '@/lib/mcp/tools/operacao';

const stage = (extra: Record<string, unknown>) => ({
  id: 'e', name: 'Stage', slug: 'etapa', description: null, position: 1, is_won: false, is_lost: false, is_archived: false,
  win_probability: null, avisar_na_central: false, expected_duration_hours: null,
  last_change_actor_kind: null, last_change_at: null, ...extra,
});

describe('description — the stage criteria, written by whoever set up the funnel', () => {
  it('body() carries the text of each step and null when there is no', () => {
    const { etapas: stages } = corpo([
      stage({ id: 'a', description: 'Entra aqui quando o cliente descreve o projeto' }),
      stage({ id: 'b', description: null }),
      stage({ id: 'c' }),
    ] as never);
    expect(stages.map(e => e.description)).toEqual(['Entra aqui quando o cliente descreve o projeto', null, null]);
    for (const e of stages) expect(Object.prototype.hasOwnProperty.call(e, 'description')).toBe(true);
  });

  it('crm_list_stages tool announces field in description', () => {
    expect(crmListStages.description).toContain('Lists a pipeline\'s active stages, in board order, with id, name, slug, position, is_won/is_lost, win_probability (win probability 0-100 or null when the stage wasn\'t calibrated), expected_duration_hours (cooling window in HOURS, or null when the stage uses the 24 h default), description (the stage\'s criterion:');
  });
});

describe('body() — what comes out to whoever reads the funnel', () => {
  it('loads the hint of each step', () => {
    const { etapas: stages } = corpo([
      stage({ id: 'a', agent_stage_hint: 'qualifying' }),
      stage({ id: 'b', agent_stage_hint: 'negotiating' }),
      stage({ id: 'c', is_won: true, agent_stage_hint: 'won' }),
    ] as never);
    expect(stages.map(e => [e.id, e.agent_stage_hint])).toEqual([
      ['a', 'qualifying'], ['b', 'negotiating'], ['c', 'won'],
    ]);
  });

  it('unmapped step exits with explicit `null` (key EXISTS)', () => {
    const { etapas: stages } = corpo([stage({ agent_stage_hint: null }), stage({})] as never);
    for (const e of stages) {
      expect(Object.prototype.hasOwnProperty.call(e, 'agent_stage_hint')).toBe(true);
      expect(e.agent_stage_hint).toBeNull();
    }
  });

  it('archived step remains out (the hint does not reopen what the rule already hides)', () => {
    const { etapas: stages } = corpo([stage({ id: 'x', is_archived: true, agent_stage_hint: 'qualified' })] as never);
    expect(stages).toEqual([]);
  });
});

describe('the crm_list_stages tool (MCP/Operator path)', () => {

  function supabase(rows: unknown[]) {
    const encadeia = (resolve: () => unknown) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.order = () => Promise.resolve(resolve());
      q.maybeSingle = () => Promise.resolve(resolve());
      return q;
    };
    return {
      from: (table: string) =>
        table === 'crm_pipelines'
          ? encadeia(() => ({ data: { id: 'p1' }, error: null }))
          : encadeia(() => ({ data: rows, error: null })),
    };
  }

  it('returns the hint of each step in the tool\'s response', async () => {
    const output = (await crmListStages.handler(
      { pipeline_id: '33000000-0000-4000-8000-000000000001' },
      {
        supabase: supabase([
          stage({ id: 'a', name: '3. Entendendo o projeto', agent_stage_hint: 'qualifying' }),
          stage({ id: 'b', name: '7. Não fechou', is_lost: true, agent_stage_hint: 'lost' }),
          stage({ id: 'c', name: 'Sem equivalente', agent_stage_hint: null }),
        ]),
        organizationId: '33000000-0000-4000-8000-000000000002',
        requestId: 'req-1',
      } as never,
    )) as { etapas: Array<{ name: string; agent_stage_hint: string | null }> };

    expect(output.etapas.map(e => [e.name, e.agent_stage_hint])).toEqual([
      ['3. Entendendo o projeto', 'qualifying'],
      ['7. Não fechou', 'lost'],
      ['Sem equivalente', null],
    ]);
  });

  it('the tool description announces the field (the model only uses what the tool says it has)', () => {
    expect(crmListStages.description).toContain('agent_stage_hint');
  });
});
