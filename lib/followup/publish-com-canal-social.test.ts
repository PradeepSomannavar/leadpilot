import { describe, it, expect } from 'vitest';
import { algumCanalExigeModeloForaDaJanela, validateFlowForPublish } from './validate-publish';
import {
  CHANNEL_CAPABILITIES,
  PROVIDERS_DE_MENSAGEM,
  capabilitiesOf,
  transportaMensagem,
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
function iaSemPlanoB(id: string): FlowNode {
  return {
    id,
    type: 'action',
    label: id,
    position: pos,
    config: { mode: 'ai_message', prompt_hint: 'retome a conversa' },
  };
}
function iaComPlanoB(id: string, fallback: string): FlowNode {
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

function fluxoDoRelato(): FlowGraph {
  return graph([trigger('t'), wait24h('w1'), iaSemPlanoB('a1'), wait24h('w2'), iaSemPlanoB('a2'), end('e')]);
}

const regraAntiga = (providers: readonly (string | null)[]): boolean =>
  providers.some((p) => transportaMensagem(p) && !capabilitiesOf(p as ChannelProvider).freeformOutsideWindow);

/** Conexões da conta, lidas da matriz — sem nomear provider em lugar nenhum. */
const CANAIS_SEM_JANELA = PROVIDERS_DE_MENSAGEM.filter((p) => CHANNEL_CAPABILITIES[p].freeformOutsideWindow);
/** O canal que EXIGE modelo: fecha a janela E tem catálogo aprovado para oferecer. */
const CANAIS_QUE_EXIGEM_MODELO = PROVIDERS_DE_MENSAGEM.filter(
  (p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow && CHANNEL_CAPABILITIES[p].requiresTemplates,
);
/** O caso da issue: fecha a janela e NÃO tem catálogo aprovado (Instagram/Facebook). */
const CANAIS_SEM_CATALOGO = PROVIDERS_DE_MENSAGEM.filter(
  (p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow && !CHANNEL_CAPABILITIES[p].requiresTemplates,
);

/** A conta do relato: WhatsApp por QR (sem janela) + o social (janela sem catálogo). */
const CONTA_DO_RELATO: readonly (string | null)[] = [...CANAIS_SEM_JANELA, ...CANAIS_SEM_CATALOGO];

function codigos(r: ReturnType<typeof validateFlowForPublish>): string[] {
  return r.ok ? [] : r.errors.map((e) => e.code);
}

describe('#3109 — publish numa conta de WhatsApp por QR + canal social (janela, sem modelo aprovado)', () => {
  it('a régua nova não conta o canal que fecha a janela sem ter catálogo aprovado', () => {
    // Guarda de forma: sem estes dois lados a matriz deixaria de ter os casos que
    // esta issue mediu, e o teste passaria a não provar nada sobre o cenário real.
    expect(CANAIS_SEM_CATALOGO.length).toBeGreaterThan(0);
    expect(CANAIS_QUE_EXIGEM_MODELO.length).toBeGreaterThan(0);
    expect(algumCanalExigeModeloForaDaJanela(CONTA_DO_RELATO)).toBe(false);
    // Controle no sentido oposto: com canal que tem janela E catálogo, exige.
    expect(algumCanalExigeModeloForaDaJanela([...CANAIS_SEM_JANELA, ...CANAIS_QUE_EXIGEM_MODELO])).toBe(true);
  });

  it('ANTES: o fluxo do relato recusava com long_wait_needs_template nos dois passos de IA', () => {
    const antes = validateFlowForPublish(fluxoDoRelato(), {
      exigeModeloForaDaJanela: regraAntiga(CONTA_DO_RELATO),
    });
    expect(antes.ok).toBe(false);
    if (!antes.ok) {
      expect(antes.errors.map((e) => e.code)).toEqual([
        'long_wait_needs_template',
        'long_wait_needs_template',
      ]);
      expect(antes.errors.map((e) => e.node_id)).toEqual(['a1', 'a2']);
    }
  });

  it('DEPOIS: o fluxo do relato publica, com o plano B fora', () => {
    const depois = validateFlowForPublish(fluxoDoRelato(), {
      exigeModeloForaDaJanela: algumCanalExigeModeloForaDaJanela(CONTA_DO_RELATO),
    });
    expect(codigos(depois)).toEqual([]);
    expect(depois.ok).toBe(true);
  });

  it('CONTROLE: conexão com janela E catálogo aprovado continua exigindo o plano B', () => {
    const r = validateFlowForPublish(fluxoDoRelato(), {
      exigeModeloForaDaJanela: algumCanalExigeModeloForaDaJanela([
        ...CANAIS_SEM_JANELA,
        ...CANAIS_QUE_EXIGEM_MODELO,
      ]),
    });
    expect(codigos(r)).toEqual(['long_wait_needs_template', 'long_wait_needs_template']);
  });

  it('CONTROLE: canal com janela e SEM modelo aprovado não exige plano B — e não se inventa aprovado nenhum', () => {
    for (const p of CANAIS_SEM_CATALOGO) {
      expect(algumCanalExigeModeloForaDaJanela([p])).toBe(false);
      expect(algumCanalExigeModeloForaDaJanela([...CANAIS_SEM_JANELA, p])).toBe(false);
    }
  });

  it('o caminho 1 do relato segue recusado: plano B que não é modelo aprovado do canal', () => {
    const doRelato = graph([trigger('t'), wait24h('w1'), iaComPlanoB('a1', TEMPLATE_ID), end('e')]);
    const r = validateFlowForPublish(doRelato, {
      exigeModeloForaDaJanela: algumCanalExigeModeloForaDaJanela(CONTA_DO_RELATO),
      modelos: { prontos: new Set([TEMPLATE_ID]), doCanal: new Set() },
    });
    expect(codigos(r)).toEqual(['modelo_inexistente']);
    // Nenhuma conexão da conta exige plano B: não há exigência a cobrar por cima.
    expect(codigos(r)).not.toContain('long_wait_needs_template');
  });

  it('o contorno do relato (trigger_config pelo PATCH) não destrava o publish', () => {
    // O gatilho não entra em nenhuma recusa — só nos avisos. Gravar as opções
    // novas pelo PATCH muda o que a varredura lê, e não o que o publish exige.
    const gatilhoDoRelato: TriggerConfig = {
      kind: 'silence',
      params: {
        threshold_minutes: 60,
        exige_resposta_da_equipe: true,
        max_enrollments_por_contato: 3,
      },
      cancel_on_reply: true,
    };
    const comGatilho = validateFlowForPublish(fluxoDoRelato(), {
      exigeModeloForaDaJanela: regraAntiga(CONTA_DO_RELATO),
      trigger: gatilhoDoRelato,
    });
    expect(codigos(comGatilho)).toEqual(['long_wait_needs_template', 'long_wait_needs_template']);
    const comGatilhoEReguaNova = validateFlowForPublish(fluxoDoRelato(), {
      exigeModeloForaDaJanela: algumCanalExigeModeloForaDaJanela(CONTA_DO_RELATO),
      trigger: gatilhoDoRelato,
    });
    expect(comGatilhoEReguaNova.ok).toBe(true);
  });
});
