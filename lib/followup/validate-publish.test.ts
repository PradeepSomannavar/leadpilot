import { describe, it, expect } from 'vitest';
import { algumCanalExigeModeloForaDaJanela, CONTA_NO_TETO, custoNoMotorDoFluxo, validateFlowForPublish } from './validate-publish';
import { CUSTO_NO_MOTOR, TETO_DE_PASSOS_DO_MOTOR } from './custo-no-motor';
import { idsDeEtapaCitados } from './etapas-citadas';
import { flowGraphSchema, NODE_TYPES, type FlowGraph, type FlowNode, type FlowEdge } from './graph-schema';
import { CHANNEL_CAPABILITIES, PROVIDERS_DE_MENSAGEM, PROVIDERS_SEM_MENSAGEM } from '../channels/capabilities';

const pos = { x: 0, y: 0 };
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000000';

function trigger(id: string): FlowNode {
  return { id, type: 'trigger', label: id, position: pos, config: {} };
}
function wait(id: string, config: Extract<FlowNode, { type: 'wait' }>['config']): FlowNode {
  return { id, type: 'wait', label: id, position: pos, config };
}
function condition(id: string): FlowNode {
  return {
    id,
    type: 'condition',
    label: id,
    position: pos,
    config: { combinator: 'and', checks: [{ field: 'steps_taken', op: 'gte', value: 0 }] },
  };
}
function classify(id: string, classes: string[], graceMs = 900_000): FlowNode {
  return {
    id,
    type: 'ai_classify',
    label: id,
    position: pos,
    config: { classes, grace_timeout_ms: graceMs, target: 'last_reply' },
  };
}
function actionTemplate(id: string, templateId = TEMPLATE_ID): FlowNode {
  return { id, type: 'action', label: id, position: pos, config: { mode: 'template', template_id: templateId } };
}
function actionAiMessage(id: string, opts: { fallback?: string } = {}): FlowNode {
  return {
    id,
    type: 'action',
    label: id,
    position: pos,
    config: { mode: 'ai_message', prompt_hint: 'hint', fallback_template_id: opts.fallback },
  };
}
function end(id: string, outcome: 'converted' | 'exhausted' | 'custom' = 'exhausted'): FlowNode {
  return { id, type: 'end', label: id, position: pos, config: { outcome } };
}

let edgeSeq = 0;
function edge(source: string, target: string, condition: FlowEdge['condition']): FlowEdge {
  edgeSeq++;
  return { id: `e${edgeSeq}`, source, target, priority: 0, condition };
}
const always = (): FlowEdge['condition'] => ({ type: 'always' });
const classMatch = (value: string): FlowEdge['condition'] => ({ type: 'class_match', value });
const condResult = (value: boolean): FlowEdge['condition'] => ({ type: 'cond_result', value });

function graph(nodes: FlowNode[], edges: FlowEdge[]): FlowGraph {
  return { nodes, edges };
}

describe('validateFlowForPublish', () => {
  it('flags no_trigger when there is no trigger node', () => {
    const g = graph(
      [wait('w1', { mode: 'fixed', duration_ms: 300_000 }), end('e1')],
      [edge('w1', 'e1', always())]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['no_trigger']);
      expect(result.errors[0]!.node_id).toBeNull();
    }
  });

  it('flags multiple_triggers for every trigger beyond the first', () => {
    const g = graph(
      [trigger('t1'), trigger('t2'), end('e1')],
      [edge('t1', 't2', always()), edge('t2', 'e1', always())]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['multiple_triggers']);
      expect(result.errors[0]!.node_id).toBe('t2');
    }
  });

  it('flags unreachable_node for nodes not reachable from the trigger', () => {
    const g = graph([trigger('t1'), end('e1'), end('orphan')], [edge('t1', 'e1', always())]);
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['unreachable_node']);
      expect(result.errors[0]!.node_id).toBe('orphan');
    }
  });

  it('flags no_end_path for reachable nodes that cannot reach an end', () => {
    const g = graph(
      [trigger('t1'), end('e1'), actionTemplate('deadend')],
      [edge('t1', 'e1', always()), edge('t1', 'deadend', always())]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['no_end_path']);
      expect(result.errors[0]!.node_id).toBe('deadend');
    }
  });

  it('flags missing_class_edge when a declared class has no outgoing edge', () => {
    const g = graph(
      [trigger('t1'), classify('c1', ['hot', 'cold']), end('e1')],
      [
        edge('t1', 'c1', always()),
        edge('c1', 'e1', classMatch('hot')),
        edge('c1', 'e1', classMatch('no_reply')),
        edge('c1', 'e1', always()),
      ]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['missing_class_edge']);
      expect(result.errors[0]!.node_id).toBe('c1');
    }
  });

  it('flags missing_no_reply_edge when there is no class_match "no_reply" edge', () => {
    const g = graph(
      [trigger('t1'), classify('c1', ['hot']), end('e1')],
      [edge('t1', 'c1', always()), edge('c1', 'e1', classMatch('hot')), edge('c1', 'e1', always())]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['missing_no_reply_edge']);
    }
  });

  it('flags missing_always_fallback when there is no always edge', () => {
    const g = graph(
      [trigger('t1'), classify('c1', ['hot']), end('e1')],
      [edge('t1', 'c1', always()), edge('c1', 'e1', classMatch('hot')), edge('c1', 'e1', classMatch('no_reply'))]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['missing_always_fallback']);
    }
  });

  it('flags grace_too_short when grace_timeout_ms is below the 15min floor', () => {
    const g = graph(
      [trigger('t1'), classify('c1', ['hot'], 500_000), end('e1')],
      [
        edge('t1', 'c1', always()),
        edge('c1', 'e1', classMatch('hot')),
        edge('c1', 'e1', classMatch('no_reply')),
        edge('c1', 'e1', always()),
      ]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['grace_too_short']);
    }
  });

  it('flags long_wait_needs_template when accumulated wait reaches 24h before an ai_message action without fallback', () => {
    const g = graph(
      [trigger('t1'), wait('w1', { mode: 'fixed', duration_ms: 86_400_000 }), actionAiMessage('a1'), end('e1')],
      [edge('t1', 'w1', always()), edge('w1', 'a1', always()), edge('a1', 'e1', always())]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['long_wait_needs_template']);
      expect(result.errors[0]!.node_id).toBe('a1');
    }
  });

  it('does not flag long_wait_needs_template when a fallback_template_id is set', () => {
    const g = graph(
      [
        trigger('t1'),
        wait('w1', { mode: 'fixed', duration_ms: 86_400_000 }),
        actionAiMessage('a1', { fallback: TEMPLATE_ID }),
        end('e1'),
      ],
      [edge('t1', 'w1', always()), edge('w1', 'a1', always()), edge('a1', 'e1', always())]
    );
    expect(validateFlowForPublish(g).ok).toBe(true);
  });

  it('does not flag long_wait_needs_template when no channel of the org has a 24h window', () => {
    const g = graph(
      [trigger('t1'), wait('w1', { mode: 'fixed', duration_ms: 90_000_000 }), actionAiMessage('a1'), end('e1')],
      [edge('t1', 'w1', always()), edge('w1', 'a1', always()), edge('a1', 'e1', always())]
    );
    expect(validateFlowForPublish(g, { exigeModeloForaDaJanela: false }).ok).toBe(true);
    const withWindow = validateFlowForPublish(g, { exigeModeloForaDaJanela: true });
    expect(withWindow.ok).toBe(false);
    if (!withWindow.ok) expect(withWindow.errors.map((e) => e.code)).toEqual(['long_wait_needs_template']);
  });

  it('algumCanalExigeModeloForaDaJanela requires template enforcement AND approved catalog', () => {

    const withoutWindow = PROVIDERS_DE_MENSAGEM.filter((p) => CHANNEL_CAPABILITIES[p].freeformOutsideWindow);
    const requiresModel = PROVIDERS_DE_MENSAGEM.filter(
      (p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow && CHANNEL_CAPABILITIES[p].requiresTemplates,
    );
    const closesWithoutCatalog = PROVIDERS_DE_MENSAGEM.filter(
      (p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow && !CHANNEL_CAPABILITIES[p].requiresTemplates,
    );
    expect(withoutWindow.length).toBeGreaterThan(0);
    expect(requiresModel.length).toBeGreaterThan(0);


    expect(closesWithoutCatalog.length).toBeGreaterThan(0);
    expect(algumCanalExigeModeloForaDaJanela([])).toBe(false);
    expect(algumCanalExigeModeloForaDaJanela(withoutWindow)).toBe(false);
    expect(algumCanalExigeModeloForaDaJanela(closesWithoutCatalog)).toBe(false);
    for (const p of requiresModel) expect(algumCanalExigeModeloForaDaJanela([...withoutWindow, p])).toBe(true);
    expect(algumCanalExigeModeloForaDaJanela([...PROVIDERS_SEM_MENSAGEM, 'provider_do_futuro', null])).toBe(false);
  });

  it('flags cycle_without_wait for a cycle containing no sufficient wait node', () => {
    const g = graph(
      [trigger('t1'), condition('c1'), condition('c2'), end('e1')],
      [
        edge('t1', 'c1', always()),
        edge('c1', 'c2', condResult(true)),
        edge('c2', 'c1', condResult(true)),
        edge('c1', 'e1', condResult(false)),
        edge('c2', 'e1', condResult(false)),
      ]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['cycle_without_wait']);
    }
  });

  it('does not flag cycle_without_wait when the cycle contains a sufficient wait node', () => {
    const g = graph(
      [trigger('t1'), condition('c1'), wait('w1', { mode: 'fixed', duration_ms: 300_000 }), end('e1')],
      [
        edge('t1', 'c1', always()),
        edge('c1', 'w1', condResult(true)),
        edge('w1', 'c1', always()),
        edge('c1', 'e1', condResult(false)),
      ]
    );
    expect(validateFlowForPublish(g).ok).toBe(true);
  });

  it('flags cycle_without_wait when a wait-free cycle shares a node with a wait-guarded one', () => {
    const g = graph(
      [trigger('t1'), condition('A'), condition('B'), wait('C', { mode: 'fixed', duration_ms: 300_000 }), end('end1')],
      [
        edge('t1', 'A', always()),
        edge('A', 'B', condResult(true)),
        edge('B', 'A', condResult(true)),
        edge('A', 'C', condResult(false)),
        edge('C', 'A', always()),
        edge('B', 'end1', condResult(false)),
      ]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['cycle_without_wait']);
    }
  });

  it('does not flag max_steps_exceeded for 28 waits (30 boxes) — the wait counts, the trigger and the end do not', () => {
    const waitNodes: FlowNode[] = [];
    const edges: FlowEdge[] = [];
    let prev = 't1';
    for (let i = 1; i <= 28; i++) {
      const id = `w${i}`;
      waitNodes.push(wait(id, { mode: 'fixed', duration_ms: 300_000 }));
      edges.push(edge(prev, id, always()));
      prev = id;
    }
    edges.push(edge(prev, 'e1', always()));
    const g = graph([trigger('t1'), ...waitNodes, end('e1')], edges); // 30 boxes, 28 counted steps
    expect(validateFlowForPublish(g).ok).toBe(true);
  });

  it('also publishes 29 waits (31 boxes): the trigger and the end stopped being a step the client feels (#2896)', () => {
    const waitNodes: FlowNode[] = [];
    const edges: FlowEdge[] = [];
    let prev = 't1';
    for (let i = 1; i <= 29; i++) {
      const id = `w${i}`;
      waitNodes.push(wait(id, { mode: 'fixed', duration_ms: 300_000 }));
      edges.push(edge(prev, id, always()));
      prev = id;
    }
    edges.push(edge(prev, 'e1', always()));
    const g = graph([trigger('t1'), ...waitNodes, end('e1')], edges);
    expect(validateFlowForPublish(g).ok).toBe(true);
  });

  describe('cap counts customer-perceived steps (#2896)', () => {
    const codes = (r: ReturnType<typeof validateFlowForPublish>) => (r.ok ? [] : r.errors.map((e) => e.code));
    const mark = (id: string, tags: string[]): FlowNode => ({
      id,
      type: 'edit_lead_tag',
      label: id,
      position: pos,
      config: { tags },
    });


    function messages(n: number): FlowGraph {
      const nodes: FlowNode[] = [trigger('t1')];
      const edges: FlowEdge[] = [];
      let previous = 't1';
      for (let i = 1; i <= n; i++) {
        const id = `a${i}`;
        nodes.push(actionTemplate(id));
        edges.push(edge(previous, id, always()));
        previous = id;
      }
      nodes.push(end('fim'));
      edges.push(edge(previous, 'fim', always()));
      return graph(nodes, edges);
    }

    it('publishes 30 steps and rejects step 31', () => {
      expect(validateFlowForPublish(messages(30))).toEqual({ ok: true });

      const r = validateFlowForPublish(messages(31));
      expect(codes(r)).toEqual(['max_steps_exceeded']);
      if (r.ok) return;
      expect(r.errors[0]!.message).toMatch(/The longest path from the trigger goes over 30 steps the customer feels \(message, question, skill and wait\) — remove one touch from the cadence\./);
    });

    it('waits weigh like messages; 16 touches plus waits exceed 30 steps', () => {
      const nodes: FlowNode[] = [trigger('t1')];
      const edges: FlowEdge[] = [];
      let previousLocal = 't1';
      for (let touch = 1; touch <= 16; touch++) {
        nodes.push(actionTemplate(`a${touch}`), wait(`w${touch}`, { mode: 'fixed', duration_ms: 300_000 }));
        edges.push(edge(previousLocal, `a${touch}`, always()), edge(`a${touch}`, `w${touch}`, always()));
        previousLocal = `w${touch}`;
      }
      nodes.push(end('fim'));
      edges.push(edge(previousLocal, 'fim', always()));

      expect(codes(validateFlowForPublish(graph(nodes, edges)))).toEqual(['max_steps_exceeded']);
    });

    it('publishes 7-touch resumption with per-touch recording: 32 boxes, 14 steps', () => {
      const QUALIFIED = 'bbbbbbbb-2222-4222-8222-222222222222';
      const NEGOTIATION = 'cccccccc-3333-4333-8333-333333333333';
      const LOST = 'aaaaaaaa-1111-4111-8111-111111111111';
      const stage = (name: string, isLoss = false) => ({
        nome: name,
        arquivada: false,
        isPerda: isLoss,
        settingsDoFunil: isLoss ? { lost_reasons: ['No budget'] } : null,
      });
      const stages = new Map([
        [QUALIFIED, stage('Qualificado · Vendas')],
        [NEGOTIATION, stage('Negociação · Vendas')],
        [LOST, stage('Perdido · Vendas', true)],
      ]);

      const checksStage = (id: string): FlowNode => ({
        id,
        type: 'condition',
        label: id,
        position: pos,
        config: {
          combinator: 'and',
          branching: 'per_check',
          checks: [
            { id: 'qualificado', label: 'Qualified', field: 'lead_stage', op: 'eq', value: QUALIFIED },
            { id: 'negociacao', label: 'Negociação', field: 'lead_stage', op: 'eq', value: NEGOTIATION },
          ],
        },
      });
      const branch = (branchId: string): FlowEdge['condition'] => ({ type: 'branch', branch_id: branchId });

      const nodes: FlowNode[] = [trigger('t1'), condition('filtro')];
      const edges: FlowEdge[] = [edge('t1', 'filtro', always())];
      let previousLocal2 = 'filtro';
      for (let touchLocal = 1; touchLocal <= 7; touchLocal++) {
        nodes.push(
          actionTemplate(`msg${touchLocal}`),
          wait(`espera${touchLocal}`, { mode: 'fixed', duration_ms: 300_000 }),
          checksStage(`confere${touchLocal}`),
          mark(`marca${touchLocal}`, [`toque-${touchLocal}`]),
        );
        edges.push(
          edge(previousLocal2, `msg${touchLocal}`, always()),
          edge(`msg${touchLocal}`, `espera${touchLocal}`, always()),
          edge(`espera${touchLocal}`, `confere${touchLocal}`, always()),
          edge(`confere${touchLocal}`, `marca${touchLocal}`, branch('qualificado')),
          edge(`confere${touchLocal}`, `marca${touchLocal}`, branch('negociacao')),
          edge(`confere${touchLocal}`, `marca${touchLocal}`, always()),
        );
        previousLocal2 = `marca${touchLocal}`;
      }
      nodes.push(
        { id: 'mover', type: 'move_lead', label: 'Move', position: pos, config: { stage_id: LOST, lost_reason: 'no_response' } },
        end('fim'),
      );
      edges.push(edge(previousLocal2, 'mover', always()), edge('mover', 'fim', always()));

      expect(nodes.length).toBe(32);
      expect(validateFlowForPublish(graph(nodes, edges), { etapas: stages })).toEqual({ ok: true });
    });

    it('classifies every node\'s perceived cost, including waits and skills', () => {
      expect(Object.keys(CONTA_NO_TETO).sort()).toEqual([...NODE_TYPES].sort());
      expect(NODE_TYPES.filter((typeLocal) => CONTA_NO_TETO[typeLocal])).toEqual([
        'wait',
        'ai_classify',
        'match_reply',
        'collect',
        'skill',
        'action',
      ]);
    });
  });

  describe('engine also has a cap (#2965)', () => {
    const codesLocal = (r: ReturnType<typeof validateFlowForPublish>) => (r.ok ? [] : r.errors.map((e) => e.code));
    const branchLocal = (branchId: string): FlowEdge['condition'] => ({ type: 'branch', branch_id: branchId });
    const markLocal = (id: string, valueLocal: string): FlowNode => ({
      id,
      type: 'edit_lead_tag',
      label: id,
      position: pos,
      config: { tags: [valueLocal] },
    });

    function touches(n: number): FlowGraph {
      const nodes: FlowNode[] = [trigger('t1')];
      const edges: FlowEdge[] = [];
      let previousLocal3 = 't1';
      for (let i = 1; i <= n; i++) {
        nodes.push(
          actionTemplate(`msg${i}`),
          markLocal(`tag${i}a`, `a${i}`),
          markLocal(`tag${i}b`, `b${i}`),
          wait(`espera${i}`, { mode: 'fixed', duration_ms: 300_000 })
        );
        edges.push(
          edge(previousLocal3, `msg${i}`, always()),
          edge(`msg${i}`, `tag${i}a`, always()),
          edge(`tag${i}a`, `tag${i}b`, always()),
          edge(`tag${i}b`, `espera${i}`, always())
        );
        previousLocal3 = `espera${i}`;
      }
      nodes.push(end('fim'));
      edges.push(edge(previousLocal3, 'fim', always()));
      return graph(nodes, edges);
    }

    it('every node type has explicit tick cost', () => {
      expect(Object.keys(CUSTO_NO_MOTOR).sort()).toEqual([...NODE_TYPES].sort());

      expect(CUSTO_NO_MOTOR.trigger).toBe(1);
      expect(CUSTO_NO_MOTOR.wait).toBe(2);
      expect(CUSTO_NO_MOTOR.end).toBe(1);

      expect(CUSTO_NO_MOTOR.action).toBe(2);

      expect(CUSTO_NO_MOTOR.condition).toBe(1);
      expect(CUSTO_NO_MOTOR.edit_lead_tag).toBe(1);
      expect(CUSTO_NO_MOTOR.move_lead).toBe(1);
    });

    it('rejects 14-touch resumption: 86 engine ticks despite 28 perceived steps', () => {
      const g = touches(14);

      expect(custoNoMotorDoFluxo(g).total).toBe(86);
      expect(custoNoMotorDoFluxo(g).total).toBeGreaterThan(TETO_DE_PASSOS_DO_MOTOR);



      expect(codesLocal(validateFlowForPublish(g))).toEqual(['max_engine_steps_exceeded']);
    });

    it('publishes 13 touches within 80-tick engine budget', () => {
      const g = touches(13);

      expect(custoNoMotorDoFluxo(g).total).toBe(80);
      expect(custoNoMotorDoFluxo(g).total).toBeLessThanOrEqual(TETO_DE_PASSOS_DO_MOTOR);
      expect(validateFlowForPublish(g)).toEqual({ ok: true });
    });

    it('service scripts use turn engine and are not judged here', () => {
      const g = graph([trigger('t1'), end('fim')], [edge('t1', 'fim', always())]);
      expect(validateFlowForPublish(g, { surface: 'atendimento' })).toEqual({ ok: true });
    });

    describe('repeat cycles count toward engine cap (#2977)', () => {
      function repeatWithReturns(maxCount: number): FlowGraph {
        return graph(
          [
            trigger('t1'),
            { id: 'r1', type: 'repeat', label: 'r1', position: pos, config: { max_count: maxCount } },
            actionTemplate('msg1'),
            wait('w1', { mode: 'fixed', duration_ms: 300_000 }),
            end('fim'),
          ],
          [
            edge('t1', 'r1', always()),
            edge('r1', 'msg1', branchLocal('body')),
            edge('msg1', 'w1', always()),
            edge('w1', 'r1', always()),
            edge('r1', 'fim', branchLocal('done')),
            edge('r1', 'fim', always()),
          ]
        );
      }

      function repeatWithTail(n: number): FlowGraph {
        const nodes: FlowNode[] = [
          trigger('t1'),
          { id: 'r1', type: 'repeat', label: 'r1', position: pos, config: { max_count: 1 } },
          actionTemplate('msg1'),
          wait('w1', { mode: 'fixed', duration_ms: 300_000 }),
        ];
        const edges: FlowEdge[] = [
          edge('t1', 'r1', always()),
          edge('r1', 'msg1', branchLocal('body')),
          edge('msg1', 'w1', always()),
          edge('w1', 'r1', always()),
        ];
        let previousLocal4 = 'r1';
        for (let i = 1; i <= n; i++) {
          nodes.push(
            actionTemplate(`cauda${i}`),
            markLocal(`tag${i}a`, `a${i}`),
            markLocal(`tag${i}b`, `b${i}`),
            wait(`espera${i}`, { mode: 'fixed', duration_ms: 300_000 })
          );
          edges.push(
            edge(previousLocal4, `cauda${i}`, i === 1 ? branchLocal('done') : always()),
            edge(`cauda${i}`, `tag${i}a`, always()),
            edge(`tag${i}a`, `tag${i}b`, always()),
            edge(`tag${i}b`, `espera${i}`, always())
          );
          previousLocal4 = `espera${i}`;
        }
        nodes.push(end('fim'));
        edges.push(edge(previousLocal4, 'fim', always()), edge('r1', 'fim', always()));
        return graph(nodes, edges);
      }

      it('rejects formerly publishable 20-repeat graph costing 103 ticks', () => {
        const g = repeatWithReturns(20);
        expect(flowGraphSchema.safeParse(g).success).toBe(true);



        const cost = custoNoMotorDoFluxo(g);
        expect(cost.total).toBe(103);
        expect(cost.cicloDeRepeat).toEqual({ node_id: 'r1', voltas: 20, peso: 5 });
        expect(codesLocal(validateFlowForPublish(g))).toEqual(['max_engine_steps_exceeded']);
      });

      it('rejection names iterations so operators know what to shorten', () => {
        const r = validateFlowForPublish(repeatWithReturns(20));
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.errors[0]!.message).toContain('The stretch the box "r1" repeats costs 5 steps per round and it allows up to 20 rounds — reduce the rounds or remove a touch from inside the repeat.');
        expect(r.errors[0]!.message).toContain('The stretch the box "r1" repeats costs 5 steps per round and it allows up to 20 rounds — reduce the rounds or remove a touch from inside the repeat.');
      });

      it('rejection uses visible box label, not internal id', () => {
        const g = repeatWithReturns(20);
        const withLabel = graph(
          g.nodes.map((n) => (n.id === 'r1' ? { ...n, label: 'Lembretes semanais' } : n)),
          g.edges
        );
        const r = validateFlowForPublish(withLabel);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.errors[0]!.message).toContain('The stretch the box "Lembretes semanais" repeats');
      });

      it('one-iteration failures blame cadence, not iteration count', () => {
        const r = validateFlowForPublish(repeatWithTail(13));
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.errors[0]!.message).not.toContain('reduza as voltas');
        expect(r.errors[0]!.message).toContain('Shorten the cadence.');
      });

      it('parallel repeat branches are not blamed for another overflowing path', () => {
        const nodes: FlowNode[] = [
          trigger('t1'),
          condition('c1'),
          { id: 'r1', type: 'repeat', label: 'r1', position: pos, config: { max_count: 3 } },
          actionTemplate('msg1'),
          wait('w1', { mode: 'fixed', duration_ms: 300_000 }),
        ];
        const edges: FlowEdge[] = [
          edge('t1', 'c1', always()),
          edge('c1', 'r1', condResult(true)),
          edge('r1', 'msg1', branchLocal('body')),
          edge('msg1', 'w1', always()),
          edge('w1', 'r1', always()),
          edge('r1', 'fim', branchLocal('done')),
          edge('r1', 'fim', always()),
        ];
        let previousLocal5 = 'c1';
        for (let i = 1; i <= 13; i++) {
          nodes.push(
            actionTemplate(`cauda${i}`),
            markLocal(`tag${i}a`, `a${i}`),
            markLocal(`tag${i}b`, `b${i}`),
            wait(`espera${i}`, { mode: 'fixed', duration_ms: 300_000 })
          );
          edges.push(
            edge(previousLocal5, `cauda${i}`, i === 1 ? condResult(false) : always()),
            edge(`cauda${i}`, `tag${i}a`, always()),
            edge(`tag${i}a`, `tag${i}b`, always()),
            edge(`tag${i}b`, `espera${i}`, always())
          );
          previousLocal5 = `espera${i}`;
        }
        nodes.push(end('fim'));
        edges.push(edge(previousLocal5, 'fim', always()));
        const g = graph(nodes, edges);

        const costLocal = custoNoMotorDoFluxo(g);
        expect(costLocal.total).toBe(81);
        expect(costLocal.cicloDeRepeat).toBeNull();
        const r = validateFlowForPublish(g);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.errors.map((e) => e.code)).toContain('max_engine_steps_exceeded');
        const rejection = r.errors.find((e) => e.code === 'max_engine_steps_exceeded')!;
        expect(rejection.message).not.toContain('reduza as voltas');
        expect(rejection.message).toContain('Shorten the cadence.');
      });

      it('identical graph with 15 iterations publishes at 78 ticks', () => {

        expect(custoNoMotorDoFluxo(repeatWithReturns(15)).total).toBe(78);
        expect(validateFlowForPublish(repeatWithReturns(15))).toEqual({ ok: true });
      });

      it('first overbudget iteration rejects: 16 iterations cost 83 ticks', () => {

        expect(custoNoMotorDoFluxo(repeatWithReturns(16)).total).toBe(83);
        expect(codesLocal(validateFlowForPublish(repeatWithReturns(16)))).toEqual(['max_engine_steps_exceeded']);
      });

      it('postcycle tails also count', () => {
        const g = repeatWithTail(13);
        expect(g.nodes.length).toBeLessThanOrEqual(60);

        expect(custoNoMotorDoFluxo(g).total).toBe(86);
        expect(codesLocal(validateFlowForPublish(g))).toEqual(['max_engine_steps_exceeded']);
      });

      it('negative control: absent done output remains rejected', () => {
        const oneReturn = repeatWithReturns(1);


        expect(validateFlowForPublish(oneReturn)).toEqual({ ok: true });

        const withoutDone = graph(
          oneReturn.nodes,
          oneReturn.edges.filter((e) => e.condition.type !== 'branch' || e.condition.branch_id !== 'done')
        );
        const r = validateFlowForPublish(withoutDone);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.errors.map((e) => [e.code, e.branch_id])).toEqual([['missing_branch_edge', 'done']]);
      });
    });
  });

  it('flags long_wait_needs_template in a wide reconverging DAG without blowing up', () => {
    const LAYERS = 27;
    const LAYER_WAIT_MS = 3_200_000; // 27 * 3.2M = 86.4M ms == 24h threshold
    const nodes: FlowNode[] = [trigger('t1')];
    const edges: FlowEdge[] = [];

    const layerId = (layer: number, branch: 'a' | 'b') => `d${layer}_${branch}`;

    for (let layer = 1; layer <= LAYERS; layer++) {
      nodes.push(wait(layerId(layer, 'a'), { mode: 'fixed', duration_ms: LAYER_WAIT_MS }));
      nodes.push(wait(layerId(layer, 'b'), { mode: 'fixed', duration_ms: LAYER_WAIT_MS }));

      const sources =
        layer === 1 ? (['t1', 't1'] as const) : ([layerId(layer - 1, 'a'), layerId(layer - 1, 'b')] as const);
      for (const source of sources) {
        edges.push(edge(source, layerId(layer, 'a'), always()));
        edges.push(edge(source, layerId(layer, 'b'), always()));
      }
    }

    nodes.push(actionAiMessage('act_bad')); // violator: no fallback_template_id
    nodes.push(actionTemplate('act_ok'));
    nodes.push(end('end_diamond'));
    for (const source of [layerId(LAYERS, 'a'), layerId(LAYERS, 'b')] as const) {
      edges.push(edge(source, 'act_bad', always()));
      edges.push(edge(source, 'act_ok', always()));
    }
    edges.push(edge('act_bad', 'end_diamond', always()));
    edges.push(edge('act_ok', 'end_diamond', always()));

    expect(nodes.length).toBe(58); // well within the schema's 60-node cap

    const start = performance.now();
    const result = validateFlowForPublish(graph(nodes, edges));
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(1000); // polynomial, not exponential
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map((e) => e.code)).toEqual(['long_wait_needs_template']);
      expect(result.errors[0]!.node_id).toBe('act_bad');
    }
  });

  it('passes a well-formed flow using all six node types', () => {
    const g = graph(
      [
        trigger('t1'),
        wait('w1', { mode: 'fixed', duration_ms: 300_000 }),
        condition('cond1'),
        classify('cl1', ['hot', 'cold']),
        actionTemplate('a_hot'),
        actionAiMessage('a_cold', { fallback: TEMPLATE_ID }),
        end('end_won', 'converted'),
        end('end_lost', 'exhausted'),
      ],
      [
        edge('t1', 'w1', always()),
        edge('w1', 'cond1', always()),
        edge('cond1', 'cl1', condResult(true)),
        edge('cond1', 'end_lost', condResult(false)),
        edge('cl1', 'a_hot', classMatch('hot')),
        edge('cl1', 'a_cold', classMatch('cold')),
        edge('cl1', 'end_lost', classMatch('no_reply')),
        edge('cl1', 'end_lost', always()),
        edge('a_hot', 'end_won', always()),
        edge('a_cold', 'end_won', always()),
      ]
    );
    const result = validateFlowForPublish(g);
    expect(result.ok).toBe(true);
  });
});

describe('validateFlowForPublish — per_check branch coverage', () => {
  const VIP = { id: 'chk_vip', label: 'Cliente VIP', field: 'tag' as const, op: 'contains' as const, value: 'vip' };
  const COLD = { id: 'chk_frio', field: 'steps_taken' as const, op: 'gte' as const, value: 3 };
  const branch = (branchId: string): FlowEdge['condition'] => ({ type: 'branch', branch_id: branchId });

  function perCheck(id: string): FlowNode {
    return {
      id,
      type: 'condition',
      label: id,
      position: pos,
      config: { combinator: 'and', branching: 'per_check', checks: [VIP, COLD] },
    };
  }


  function withBranches(extra: FlowEdge[]): FlowGraph {
    return graph(
      [trigger('t1'), perCheck('c1'), end('fim')],
      [edge('t1', 'c1', always()), ...extra]
    );
  }

  it('publishes when EVERY output, including none-match, has destination', () => {
    const result = validateFlowForPublish(
      withBranches([
        edge('c1', 'fim', branch('chk_vip')),
        edge('c1', 'fim', branch('chk_frio')),
        edge('c1', 'fim', always()),
      ])
    );
    expect(result).toEqual({ ok: true });
  });

  it('identifies RULE missing output rather than generic incomplete node', () => {
    const result = validateFlowForPublish(
      withBranches([edge('c1', 'fim', branch('chk_vip')), edge('c1', 'fim', always())])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const withoutOutput = result.errors.filter((e) => e.code === 'missing_branch_edge');
    expect(withoutOutput).toHaveLength(1);
    expect(withoutOutput[0]!.branch_id).toBe('chk_frio');
    expect(withoutOutput[0]!.node_id).toBe('c1');
  });

  it('messages use user-written labels', () => {
    const result = validateFlowForPublish(
      withBranches([edge('c1', 'fim', branch('chk_frio')), edge('c1', 'fim', always())])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.find((e) => e.branch_id === 'chk_vip')!.message).toContain('Cliente VIP');
  });

  it('unlabeled rules use vocabulary descriptions, never raw ids', () => {
    const result = validateFlowForPublish(
      withBranches([edge('c1', 'fim', branch('chk_vip')), edge('c1', 'fim', always())])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const msg = result.errors.find((e) => e.branch_id === 'chk_frio')!.message;
    expect(msg).not.toContain('chk_frio');
    expect(msg).not.toContain('steps_taken');
    expect(msg).toMatch(/steps/i);
  });

  it('missing none-match output rejects to prevent stuck leads', () => {
    const result = validateFlowForPublish(
      withBranches([edge('c1', 'fim', branch('chk_vip')), edge('c1', 'fim', branch('chk_frio'))])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const withoutEscape = result.errors.filter((e) => e.code === 'missing_always_fallback');
    expect(withoutEscape).toHaveLength(1);
    expect(withoutEscape[0]!.branch_id).toBe('else');
  });

  it('combined v1 nodes remain exempt from new per-rule requirement', () => {


    const agreement: FlowNode = {
      id: 'c1',
      type: 'condition',
      label: 'c1',
      position: pos,
      config: { combinator: 'and', checks: [VIP, COLD] },
    };
    const g = graph(
      [trigger('t1'), agreement, end('fim')],
      [edge('t1', 'c1', always()), edge('c1', 'fim', condResult(true))]
    );
    expect(validateFlowForPublish(g)).toEqual({ ok: true });
  });
});

describe('validateFlowForPublish — migrated ai_classify branch coverage', () => {
  const BRANCHES = [
    { id: 'br_quente', label: 'quente' },
    { id: 'br_frio', label: 'frio' },
  ];
  const branch = (branchId: string): FlowEdge['condition'] => ({ type: 'branch', branch_id: branchId });

  function classifyV2(id: string): FlowNode {
    return {
      id,
      type: 'ai_classify',
      label: id,
      position: pos,
      config: { classes: ['quente', 'frio'], branches: BRANCHES, grace_timeout_ms: 900_000, target: 'last_reply' },
    };
  }

  function graphLocal(outputs: FlowEdge[]): FlowGraph {
    return graph(
      [trigger('t1'), classifyV2('ac1'), end('fim')],
      [edge('t1', 'ac1', always()), ...outputs]
    );
  }

  it('v2 graphs publish with one edge per branch without class_match', () => {
    const result = validateFlowForPublish(
      graphLocal([
        edge('ac1', 'fim', branch('br_quente')),
        edge('ac1', 'fim', branch('br_frio')),
        edge('ac1', 'fim', branch('no_reply')),
        edge('ac1', 'fim', always()),
      ])
    );
    expect(result).toEqual({ ok: true });
  });

  it('rejection names CLASS missing output', () => {
    const result = validateFlowForPublish(
      graphLocal([
        edge('ac1', 'fim', branch('br_quente')),
        edge('ac1', 'fim', branch('no_reply')),
        edge('ac1', 'fim', always()),
      ])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const withoutOutputLocal = result.errors.filter((e) => e.code === 'missing_branch_edge');
    expect(withoutOutputLocal).toHaveLength(1);
    expect(withoutOutputLocal[0]!.branch_id).toBe('br_frio');
    expect(withoutOutputLocal[0]!.message).toContain('frio');
  });

  it('missing no-reply output rejects', () => {
    const result = validateFlowForPublish(
      graphLocal([
        edge('ac1', 'fim', branch('br_quente')),
        edge('ac1', 'fim', branch('br_frio')),
        edge('ac1', 'fim', always()),
      ])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.branch_id === 'no_reply')).toBe(true);
  });
});

describe('validateFlowForPublish — match_reply branch coverage', () => {
  const BRANCHESLocal = [
    { id: 'br_sim', label: 'Yes', op: 'eq' as const, pattern: 'sim' },
    { id: 'br_nao', label: 'No', op: 'contains' as const, pattern: 'nao' },
  ];
  const branch = (branchId: string): FlowEdge['condition'] => ({ type: 'branch', branch_id: branchId });

  function matchV2(id: string): FlowNode {
    return {
      id,
      type: 'match_reply',
      label: id,
      position: pos,
      config: { branches: BRANCHESLocal, grace_timeout_ms: 900_000 },
    };
  }

  function graphLocal2(outputsLocal: FlowEdge[]): FlowGraph {
    return graph(
      [trigger('t1'), matchV2('mr1'), end('fim')],
      [edge('t1', 'mr1', always()), ...outputsLocal]
    );
  }

  it('publishes branch edges plus no_reply and always', () => {
    const result = validateFlowForPublish(
      graphLocal2([
        edge('mr1', 'fim', branch('br_sim')),
        edge('mr1', 'fim', branch('br_nao')),
        edge('mr1', 'fim', branch('no_reply')),
        edge('mr1', 'fim', always()),
      ])
    );
    expect(result).toEqual({ ok: true });
  });

  it('rejects declared branches without outputs', () => {
    const result = validateFlowForPublish(
      graphLocal2([
        edge('mr1', 'fim', branch('br_sim')),
        edge('mr1', 'fim', branch('no_reply')),
        edge('mr1', 'fim', always()),
      ])
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const withoutOutputLocal2 = result.errors.filter((e) => e.code === 'missing_branch_edge');
    expect(withoutOutputLocal2).toHaveLength(1);
    expect(withoutOutputLocal2[0]!.branch_id).toBe('br_nao');
  });
});

describe('validateFlowForPublish — repeat branch coverage', () => {
  const branch = (branchId: string): FlowEdge['condition'] => ({ type: 'branch', branch_id: branchId });

  function repeatNode(id: string): FlowNode {
    return { id, type: 'repeat', label: id, position: pos, config: { max_count: 12 } };
  }

  it('publishes body + done + always with a wait in the cycle', () => {
    const result = validateFlowForPublish(
      graph(
        [
          trigger('t1'),
          repeatNode('rp1'),
          wait('w1', { mode: 'fixed', duration_ms: 300_000 }),
          end('fim'),
        ],
        [
          edge('t1', 'rp1', always()),
          edge('rp1', 'w1', branch('body')),
          edge('rp1', 'fim', branch('done')),
          edge('rp1', 'fim', always()),
          edge('w1', 'rp1', always()),
        ]
      )
    );
    expect(result).toEqual({ ok: true });
  });

  it('rejects missing next-iteration output', () => {
    const result = validateFlowForPublish(
      graph(
        [trigger('t1'), repeatNode('rp1'), end('fim')],
        [
          edge('t1', 'rp1', always()),
          edge('rp1', 'fim', branch('done')),
          edge('rp1', 'fim', always()),
        ]
      )
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.branch_id === 'body')).toBe(true);
  });
});

describe('validateFlowForPublish — rules must be decidable', () => {
  const PAID_STAGE = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
  const STAGE_ARCHIVED = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
  const STAGE_DELETED = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
  const stagesLocal = new Map([
    [PAID_STAGE, { nome: 'Pago · Vendas', arquivada: false, isPerda: false, settingsDoFunil: null }],
    [STAGE_ARCHIVED, { nome: 'Antiga · Vendas', arquivada: true, isPerda: false, settingsDoFunil: null }],
  ]);
  type Check = Extract<FlowNode, { type: 'condition' }>['config']['checks'][number];


  function withRules(checks: Check[], modeLocal: 'combined' | 'per_check' = 'combined'): FlowGraph {
    const byRule = modeLocal === 'per_check';
    const c1: FlowNode = {
      id: 'c1',
      type: 'condition',
      label: 'c1',
      position: pos,
      config: {
        combinator: 'and',
        ...(byRule ? { branching: 'per_check' as const } : {}),
        checks: byRule ? checks.map((c, i) => ({ ...c, id: `regra-${i + 1}` })) : checks,
      },
    };
    const outputsLocal2 = byRule
      ? [...checks.map((_, i) => edge('c1', 'fim', { type: 'branch', branch_id: `regra-${i + 1}` })), edge('c1', 'fim', always())]
      : [edge('c1', 'fim', condResult(true)), edge('c1', 'fim', condResult(false))];
    return graph([trigger('t1'), c1, end('fim')], [edge('t1', 'c1', always()), ...outputsLocal2]);
  }

  const codesLocal2 = (r: ReturnType<typeof validateFlowForPublish>) => (r.ok ? [] : r.errors.map((e) => e.code));

  it('valueless rules fail both modes and identify per-rule output', () => {
    const empty: Check = { field: 'tag', op: 'eq', value: '  ' };
    expect(codesLocal2(validateFlowForPublish(withRules([empty]), { etapas: stagesLocal }))).toEqual(['empty_check_value']);

    const r = validateFlowForPublish(withRules([{ field: 'tag', op: 'eq', value: 'vip' }, empty], 'per_check'), { etapas: stagesLocal });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ node_id: 'c1', code: 'empty_check_value', branch_id: 'regra-2' });
    expect(r.errors[0]!.message).toMatch(/rule 2/i);
  });

  it('nonnumeric textual steps reject; numeric strings pass', () => {
    expect(codesLocal2(validateFlowForPublish(withRules([{ field: 'steps_taken', op: 'gte', value: 'três' }]), { etapas: stagesLocal }))).toEqual([
      'check_value_not_number',
    ]);
    expect(validateFlowForPublish(withRules([{ field: 'steps_taken', op: 'gte', value: '3' }]), { etapas: stagesLocal })).toEqual({ ok: true });

    expect(validateFlowForPublish(withRules([{ field: 'steps_taken', op: 'lte', value: 2.5 }]), { etapas: stagesLocal })).toEqual({ ok: true });
  });

  it('legacy stage names reject with list-selection guidance', () => {
    const r = validateFlowForPublish(withRules([{ field: 'lead_stage', op: 'eq', value: 'PAGO' }]), { etapas: stagesLocal });
    expect(codesLocal2(r)).toEqual(['check_stage_not_found']);
    if (r.ok) return;
    expect(r.errors[0]!.message).toContain('PAGO');
    expect(r.errors[0]!.message).toMatch(/Choose the stage/i);
  });

  it('deleted stages reject without echoing ids', () => {
    const r = validateFlowForPublish(withRules([{ field: 'lead_stage', op: 'neq', value: STAGE_DELETED }]), { etapas: stagesLocal });
    expect(codesLocal2(r)).toEqual(['check_stage_not_found']);
    if (r.ok) return;
    expect(r.errors[0]!.message).not.toContain(STAGE_DELETED);
  });

  it('archived stages reject because no deal can occupy them', () => {
    const r = validateFlowForPublish(withRules([{ field: 'lead_stage', op: 'eq', value: STAGE_ARCHIVED }]), { etapas: stagesLocal });
    expect(codesLocal2(r)).toEqual(['check_stage_archived']);
    if (r.ok) return;
    expect(r.errors[0]!.message).toContain('Antiga · Vendas');
  });

  it('active stages publish; other same-node failures display stage NAME', () => {
    expect(validateFlowForPublish(withRules([{ field: 'lead_stage', op: 'eq', value: PAID_STAGE }]), { etapas: stagesLocal })).toEqual({ ok: true });

    const withoutOutputLocal3 = withRules([{ field: 'lead_stage', op: 'eq', value: PAID_STAGE }], 'per_check');
    withoutOutputLocal3.edges = withoutOutputLocal3.edges.filter((e) => e.condition.type !== 'branch');
    const r = validateFlowForPublish(withoutOutputLocal3, { etapas: stagesLocal });
    expect(codesLocal2(r)).toEqual(['missing_branch_edge']);
    if (r.ok) return;
    expect(r.errors[0]!.message).toContain('Pago · Vendas');
    expect(r.errors[0]!.message).not.toContain(PAID_STAGE);
  });

  it('absent stage lists skip existence checks rather than guessing', () => {
    expect(validateFlowForPublish(withRules([{ field: 'lead_stage', op: 'eq', value: 'PAGO' }]))).toEqual({ ok: true });
  });
});

describe('publishing by surface — service scripts (#1130)', () => {
  function question(id: string, key = id): FlowNode {
    return {
      id,
      type: 'collect',
      label: id,
      position: pos,
      config: { key, label: id, type: 'text', required: true, permite_correcao: true },
    };
  }
  const codesLocal3 = (g: FlowGraph, surface?: 'followup' | 'atendimento') => {
    const r = validateFlowForPublish(g, surface ? { surface } : {});
    return r.ok ? [] : r.errors.map((e) => e.code);
  };

  it('linear start → question → end scripts publish', () => {
    const g = graph(
      [trigger('t'), question('nome'), end('f', 'converted')],
      [edge('t', 'nome', always()), edge('nome', 'f', always())],
    );
    expect(validateFlowForPublish(g, { surface: 'atendimento' })).toEqual({ ok: true });
  });

  it('scripts containing waits reject with box name', () => {
    const g = graph(
      [trigger('t'), wait('w', { mode: 'fixed', duration_ms: 3_600_000 }), end('f')],
      [edge('t', 'w', always()), edge('w', 'f', always())],
    );
    expect(codesLocal3(g, 'atendimento')).toContain('no_fora_da_superficie');
  });

  it('follow-ups containing questions reject; clock does not ask', () => {
    const g = graph(
      [trigger('t'), question('nome'), end('f')],
      [edge('t', 'nome', always()), edge('nome', 'f', always())],
    );
    expect(codesLocal3(g)).toContain('no_fora_da_superficie');
    expect(codesLocal3(g, 'followup')).toContain('no_fora_da_superficie');
  });

  it('branching service scripts reject', () => {
    const g = graph(
      [trigger('t'), question('a'), question('b'), end('f')],
      [edge('t', 'a', always()), edge('t', 'b', always()), edge('a', 'f', always()), edge('b', 'f', always())],
    );
    expect(codesLocal3(g, 'atendimento')).toContain('roteiro_ramificado');
  });

  it('repeated questions for one field reject', () => {
    const g = graph(
      [trigger('t'), question('a', 'cidade'), question('b', 'cidade'), end('f')],
      [edge('t', 'a', always()), edge('a', 'b', always()), edge('b', 'f', always())],
    );
    expect(codesLocal3(g, 'atendimento')).toContain('campo_repetido');
  });

  describe('cyclic chaining — review of #1573', () => {
    const chainsFor = (flow: string): FlowNode => ({
      id: 'f',
      type: 'end',
      label: 'f',
      position: pos,
      config: { outcome: 'converted', ao_finalizar: { tipo: 'proximo_fluxo', fluxo: flow } },
    });
    const scriptThatWillFor = (flowLocal: string) =>
      graph([trigger('t'), question('a'), chainsFor(flowLocal)], [edge('t', 'a', always()), edge('a', 'f', always())]);
    const ctx = (chains: Array<[string, string[]]>) => ({
      surface: 'atendimento' as const,
      roteiro: {
        pointerId: 'A',
        encadeamentos: new Map(chains.map(([id, next]) => [id, { nome: `Roteiro ${id}`, proximos: next }])),
      },
    });
    const errorsLocal = (g: FlowGraph, c: ReturnType<typeof ctx>) => {
      const r = validateFlowForPublish(g, c);
      return r.ok ? [] : r.errors;
    };

    it('⭐ A → B → A rejects at End with chain details', () => {
      const e = errorsLocal(scriptThatWillFor('B'), ctx([['B', ['A']]]));
      expect(e.map((x) => x.code)).toEqual(['roteiro_em_ciclo']);
      expect(e[0]!.node_id).toBe('f');
      expect(e[0]!.message).toContain('Roteiro B');
    });

    it('longer A → B → C → A cycles also reject', () => {
      expect(errorsLocal(scriptThatWillFor('B'), ctx([['B', ['C']], ['C', ['A']]])).map((x) => x.code)).toEqual([
        'roteiro_em_ciclo',
      ]);
    });

    it('A → A rejects', () => {
      expect(errorsLocal(scriptThatWillFor('A'), ctx([])).map((x) => x.code)).toEqual(['roteiro_em_ciclo']);
    });

    it('acyclic A → B → C passes; unrelated B ↔ C cycles do not trap search', () => {
      expect(errorsLocal(scriptThatWillFor('B'), ctx([['B', ['C']], ['C', []]]))).toEqual([]);
      expect(errorsLocal(scriptThatWillFor('B'), ctx([['B', ['C']], ['C', ['B']]]))).toEqual([]);
    });
  });
});

describe('validateFlowForPublish — action nodes (#2065)', () => {
  const ACTIVE = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
  const ARCHIVED = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
  const database = new Map([
    [ACTIVE, { nome: 'Proposta · Vendas', arquivada: false, isPerda: false, settingsDoFunil: null }],
    [ARCHIVED, { nome: 'Antiga · Vendas', arquivada: true, isPerda: false, settingsDoFunil: null }],
  ]);
  const codesLocal4 = (r: ReturnType<typeof validateFlowForPublish>) => (r.ok ? [] : r.errors.map((e) => e.code));

  function withAction(actionLocal: FlowNode): FlowGraph {
    return graph([trigger('t1'), actionLocal, end('fim')], [edge('t1', actionLocal.id, always()), edge(actionLocal.id, 'fim', always())]);
  }
  const move = (stage_id: string): FlowNode => ({ id: 'm1', type: 'move_lead', label: 'Move', position: pos, config: { stage_id } });
  const markLocal2 = (tags: string[]): FlowNode => ({ id: 'g1', type: 'edit_lead_tag', label: 'Tag', position: pos, config: { tags } });


  function publish(g: FlowGraph) {
    const stagesLocal2 = new Map(idsDeEtapaCitados(g.nodes).flatMap((id) => (database.has(id) ? [[id, database.get(id)!] as const] : [])));
    return validateFlowForPublish(g, { etapas: stagesLocal2 });
  }

  it('moves to active stages publish', () => {
    expect(publish(withAction(move(ACTIVE)))).toEqual({ ok: true });
  });

  it('moves without selected stages reject even without database data', () => {
    expect(codesLocal4(validateFlowForPublish(withAction(move('  '))))).toEqual(['etapa_destino_ausente']);
  });

  it('moves to archived stages reject with stage name', () => {
    const r = publish(withAction(move(ARCHIVED)));
    expect(codesLocal4(r)).toEqual(['etapa_destino_arquivada']);
    if (r.ok) return;
    expect(r.errors[0]!.message).toContain('Antiga · Vendas');
  });

  it('empty/blank tags reject; nonempty tags publish', () => {
    expect(codesLocal4(publish(withAction(markLocal2([]))))).toEqual(['tag_ausente']);
    expect(codesLocal4(publish(withAction(markLocal2(['vip', '  ']))))).toEqual(['tag_ausente']);
    expect(publish(withAction(markLocal2(['vip'])))).toEqual({ ok: true });
  });
});
