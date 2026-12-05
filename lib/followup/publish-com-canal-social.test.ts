import { describe, it, expect } from 'vitest';
import { anyChannelRequiresTemplateOutsideWindow, validateFlowForPublish } from './validate-publish';
import {
  CHANNEL_CAPABILITIES,
  MESSAGE_PROVIDERS,
  capabilitiesOf,
  carriesMessages,
  type ChannelProvider,
} from '../channels/capabilities';
import type { TriggerConfig } from './api-schemas';
import type { FlowEdge, FlowGraph, FlowNode } from './graph-schema';

const pos = { x: 0, y: 0 };
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000000';

function trigger(id: string): FlowNode {
  return { id, type: 'trigger', label: id, position: pos, config: {} };
}
function wait24h(id: string): FlowNode {
  return { id, type: 'wait', label: id, position: pos, config: { mode: 'fixed', duration_ms: 86_400_000 } };
}
function aiWithoutPlanB(id: string): FlowNode {
  return {
    id,
    type: 'action',
    label: id,
    position: pos,
    config: { mode: 'ai_message', prompt_hint: 'retome a conversa' },
  };
}
function aiWithPlanB(id: string, fallback: string): FlowNode {
  return {
    id,
    type: 'action',
    label: id,
    position: pos,
    config: { mode: 'ai_message', prompt_hint: 'retome a conversa', fallback_template_id: fallback },
  };
}
function end(id: string): FlowNode {
  return { id, type: 'end', label: id, position: pos, config: { outcome: 'exhausted' } };
}

let seq = 0;
function edge(source: string, target: string): FlowEdge {
  seq++;
  return { id: `e${seq}`, source, target, priority: 0, condition: { type: 'always' } };
}
function graph(nodes: FlowNode[]): FlowGraph {
  return { nodes, edges: nodes.slice(0, -1).map((n, i) => edge(n.id, nodes[i + 1]!.id)) };
}

function flowOfReport(): FlowGraph {
  return graph([trigger('t'), wait24h('w1'), aiWithoutPlanB('a1'), wait24h('w2'), aiWithoutPlanB('a2'), end('e')]);
}

const ruleOldest = (providers: readonly (string | null)[]): boolean =>
  providers.some((p) => carriesMessages(p) && !capabilitiesOf(p as ChannelProvider).freeformOutsideWindow);


const CHANNELS_WITHOUT_WINDOW = MESSAGE_PROVIDERS.filter((p) => CHANNEL_CAPABILITIES[p].freeformOutsideWindow);

const CHANNELS_THAT_REQUIRE_MODEL = MESSAGE_PROVIDERS.filter(
  (p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow && CHANNEL_CAPABILITIES[p].requiresTemplates,
);

const CHANNELS_WITHOUT_CATALOG = MESSAGE_PROVIDERS.filter(
  (p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow && !CHANNEL_CAPABILITIES[p].requiresTemplates,
);


const REPORT_ACCOUNT: readonly (string | null)[] = [...CHANNELS_WITHOUT_WINDOW, ...CHANNELS_WITHOUT_CATALOG];

function codes(r: ReturnType<typeof validateFlowForPublish>): string[] {
  return r.ok ? [] : r.errors.map((e) => e.code);
}

describe('#3109 — QR WhatsApp plus social channels with windows but no approved catalogs', () => {
  it('new rule excludes windowed channels lacking approved catalogs', () => {


    expect(CHANNELS_WITHOUT_CATALOG.length).toBeGreaterThan(0);
    expect(CHANNELS_THAT_REQUIRE_MODEL.length).toBeGreaterThan(0);
    expect(anyChannelRequiresTemplateOutsideWindow(REPORT_ACCOUNT)).toBe(false);

    expect(anyChannelRequiresTemplateOutsideWindow([...CHANNELS_WITHOUT_WINDOW, ...CHANNELS_THAT_REQUIRE_MODEL])).toBe(true);
  });

  it('BEFORE: reported flow rejects both AI steps with long_wait_needs_template', () => {
    const before = validateFlowForPublish(flowOfReport(), {
      exigeModeloForaDaJanela: ruleOldest(REPORT_ACCOUNT),
    });
    expect(before.ok).toBe(false);
    if (!before.ok) {
      expect(before.errors.map((e) => e.code)).toEqual([
        'long_wait_needs_template',
        'long_wait_needs_template',
      ]);
      expect(before.errors.map((e) => e.node_id)).toEqual(['a1', 'a2']);
    }
  });

  it('AFTER: reported flow publishes without external fallback', () => {
    const after = validateFlowForPublish(flowOfReport(), {
      exigeModeloForaDaJanela: anyChannelRequiresTemplateOutsideWindow(REPORT_ACCOUNT),
    });
    expect(codes(after)).toEqual([]);
    expect(after.ok).toBe(true);
  });

  it('CONTROL: window AND approved catalog still require fallback', () => {
    const r = validateFlowForPublish(flowOfReport(), {
      exigeModeloForaDaJanela: anyChannelRequiresTemplateOutsideWindow([
        ...CHANNELS_WITHOUT_WINDOW,
        ...CHANNELS_THAT_REQUIRE_MODEL,
      ]),
    });
    expect(codes(r)).toEqual(['long_wait_needs_template', 'long_wait_needs_template']);
  });

  it('CONTROL: window WITHOUT approved templates requires no invented fallback', () => {
    for (const p of CHANNELS_WITHOUT_CATALOG) {
      expect(anyChannelRequiresTemplateOutsideWindow([p])).toBe(false);
      expect(anyChannelRequiresTemplateOutsideWindow([...CHANNELS_WITHOUT_WINDOW, p])).toBe(false);
    }
  });

  it('reported path 1 still rejects nonapproved channel fallback', () => {
    const ofReport = graph([trigger('t'), wait24h('w1'), aiWithPlanB('a1', TEMPLATE_ID), end('e')]);
    const r = validateFlowForPublish(ofReport, {
      exigeModeloForaDaJanela: anyChannelRequiresTemplateOutsideWindow(REPORT_ACCOUNT),
      modelos: { prontos: new Set([TEMPLATE_ID]), doCanal: new Set() },
    });
    expect(codes(r)).toEqual(['modelo_inexistente']);

    expect(codes(r)).not.toContain('long_wait_needs_template');
  });

  it('PATCH trigger_config workaround does not unlock publishing', () => {


    const triggerOfReport: TriggerConfig = {
      kind: 'silence',
      params: {
        threshold_minutes: 60,
        exige_resposta_da_equipe: true,
        max_enrollments_por_contato: 3,
      },
      cancel_on_reply: true,
    };
    const withTrigger = validateFlowForPublish(flowOfReport(), {
      exigeModeloForaDaJanela: ruleOldest(REPORT_ACCOUNT),
      trigger: triggerOfReport,
    });
    expect(codes(withTrigger)).toEqual(['long_wait_needs_template', 'long_wait_needs_template']);
    const withTriggerERuleNew = validateFlowForPublish(flowOfReport(), {
      exigeModeloForaDaJanela: anyChannelRequiresTemplateOutsideWindow(REPORT_ACCOUNT),
      trigger: triggerOfReport,
    });
    expect(withTriggerERuleNew.ok).toBe(true);
  });
});
