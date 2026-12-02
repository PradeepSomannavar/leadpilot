import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { destinoDoVeredito, passagemExplicitaPendente, resolveConversationTurn } from './resolve-turn-agent';
import { loadPublishedAgentConfigById, type PublishedAgentConfig } from './agent-config';
import { agenteDaCampanhaDaConversa } from './agente-da-campanha';
import { loadActiveRouter, type LoadedRouter } from './router-config';
import { transferirAgenteDaConversa } from './transferir-agente';

vi.mock('./router-config', () => ({ loadActiveRouter: vi.fn() }));
vi.mock('./agente-da-campanha', () => ({ agenteDaCampanhaDaConversa: vi.fn() }));
vi.mock('./agent-config', () => ({
  loadPublishedAgentConfigById: vi.fn(),
  loadPublishedAgentConfig: vi.fn(),
  escolherAgenteDoNumero: vi.fn(),
}));

const ORG = '11111111-1111-4111-8111-111111111111';
const CONVERSATION = '33333333-3333-4333-8333-333333333333';
const CHANNEL = '44444444-4444-4444-8444-444444444444';
const ROUTER = '77777777-7777-4777-8777-777777777777';
const USER = '99999999-9999-4999-8999-999999999999';
const AGENT_SALES = 'aaaaaaaa-2222-4000-8000-000000000001';
const AGENT_AUTOMATION = 'aaaaaaaa-2222-4000-8000-000000000002';

function published(agentId: string, extra: Partial<PublishedAgentConfig> = {}): PublishedAgentConfig {
  return {
    agentId,
    versionId: `v-${agentId}`,
    agentName: agentId,
    systemPrompt: 'prompt',
    provider: 'anthropic',
    model: 'claude-haiku-4-5',
    credentialId: null,
    maxSteps: 5,
    historyMessageWindow: 20,
    historyTokenWindow: 4000,
    handoffKeywords: [],
    handoffToolEnabled: false,
    proposalAiDraftEnabled: true,
    splitMessages: false,
    splitMaxChars: 900,
    inboundDebounceMs: null,
    replyMinIntervalMs: null,
    multimodalInput: false,
    casesEnabled: false,
    toolIds: [],
    knowledgeSourceIds: [],
    skillNames: null,
    activeKbVersionId: null,
    ragTopK: 5,
    ragSimilarityThreshold: 0.72,
    janelaDeAtendimento: null,
    versionCreatedBy: null,
    operatorEnabled: false,
    operatorModel: null,
    operatorToolIds: [],
    pipelineIds: [],
    agentCreatedBy: null,
    vozEnabled: false,
    vozQuando: 'espelhar',
    pausedAt: null,
    ...extra,
  } as PublishedAgentConfig;
}

function router(extra: Partial<LoadedRouter> = {}): LoadedRouter {
  return {
    id: ROUTER,
    name: 'Roteador do número',
    classifierModel: 'claude-haiku-4-5',
    classifierProvider: null,
    sticky: true,
    minConfidence: 0.6,
    fallbackAgentId: null,
    members: [
      { agentId: AGENT_SALES, intentName: 'vendas', intentDescription: 'quer comprar', examples: [] },
      { agentId: AGENT_AUTOMATION, intentName: 'automacao', intentDescription: 'quer automatizar', examples: [] },
    ],
    ...extra,
  };
}

interface Conversa {
  channel_session_id: string;
  status: string;
  active_ai_agent_id: string | null;
  active_intent: string | null;
  active_agent_set_at: string | null;
  active_agent_transfer_at: string | null;
}

function databaseFake(options: { status?: string } = {}) {
  let clock = Date.UTC(2026, 10, 12, 13, 0, 0);
  const now = () => {
    clock += 1_000;
    return new Date(clock).toISOString();
  };
  const conversation: Conversa = {
    channel_session_id: CHANNEL,
    status: options.status ?? 'open',
    active_ai_agent_id: null,
    active_intent: null,
    active_agent_set_at: null,
    active_agent_transfer_at: null,
  };
  const decisions: { outcome: string; intent: string | null; agent: string | null; origem: string | null }[] = [];
  const queries: string[] = [];

  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push(sql);

      if (/with destino as \(\s*update conversations/i.test(sql)) {
        conversation.active_ai_agent_id = params[2] as string;
        conversation.active_intent = params[3] as string;
        const stamp = now();
        conversation.active_agent_set_at = stamp;
        conversation.active_agent_transfer_at = stamp;
        decisions.push({ outcome: 'transferred', intent: params[3] as string, agent: params[2] as string, origem: 'acao' });
        return { rows: [], rowCount: 1 };
      }

      if (/select channel_session_id, active_ai_agent_id\s+from conversations/i.test(sql)) {
        return { rows: [{ channel_session_id: conversation.channel_session_id, active_ai_agent_id: conversation.active_ai_agent_id }] };
      }

      if (sql.includes('from conversations where organization_id=$1 and id=$2')) {
        return {
          rows: [{
            active_ai_agent_id: conversation.active_ai_agent_id,
            active_intent: conversation.active_intent,
            active_agent_set_at: conversation.active_agent_set_at,
            active_agent_transfer_at: conversation.active_agent_transfer_at,
          }],
        };
      }

      if (/update conversations\s+set active_ai_agent_id = \$3, active_intent = \$4, active_agent_set_at = now\(\)/i.test(sql)) {
        conversation.active_ai_agent_id = params[2] as string;
        conversation.active_intent = params[3] as string;
        conversation.active_agent_set_at = now();
        return { rows: [] };
      }

      if (sql.includes('id<>$3')) return { rows: [] };

      if (sql.includes("direction='inbound'")) {
        return { rows: [{ id: 'msg-1', body: 'quero automatizar meus atendimentos', type: 'text', media_url: null, media_storage_path: null, media_derived_text: null }] };
      }
      throw new Error(`pool dublê sem resposta para: ${sql.slice(0, 90)}`);
    }),
  } as unknown as pg.Pool;

  const persistStickyOfTurn = async (agentId: string, intentName: string | null) => {
    await pool.query(
      `update conversations
           set active_ai_agent_id = $3, active_intent = $4, active_agent_set_at = now()
           where organization_id = $1 and id = $2`,
      [ORG, CONVERSATION, agentId, intentName],
    );
  };

  return { pool, conversa: conversation, decisoes: decisions, consultas: queries, persistirStickyDoTurno: persistStickyOfTurn };
}

function jevDisabled() {
  const jev = {
    estado: Promise.resolve('desligada' as const),
    escolha: Promise.resolve(null),
    modo: Promise.resolve('comparacao' as const),
    observar: vi.fn(),
  };
  return vi.fn(() => jev);
}


function depsOfTurn(classifyIntent: ReturnType<typeof vi.fn>, log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }) {
  return {
    log,
    classifyIntent,
    registrarDecisao: vi.fn(),
    carregarFatosDoCrmDoContato: vi.fn().mockResolvedValue({
      fatos: { funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 }, motivo: null,
    }),
    consultarJev: jevDisabled(),
    temIaDeSempre: vi.fn().mockResolvedValue(true),
    agenteDaCampanha: vi.fn().mockResolvedValue(null),
  } as never;
}

const inputOfTurn = {
  tenantId: ORG,
  leadId: '22222222-2222-4222-8222-222222222222',
  jobId: '55555555-5555-4555-8555-555555555555',
  conversationId: CONVERSATION,
  channelSessionId: CHANNEL,
  inbound: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadActiveRouter).mockResolvedValue(router());
  vi.mocked(agenteDaCampanhaDaConversa).mockResolvedValue(null);
  vi.mocked(loadPublishedAgentConfigById).mockImplementation(async (_db, _org, id) => published(id));
});

describe('#4318 — explicit handoff survives the next turn', () => {
  it('turn 1 hands off; turn 2 changes subject with high confidence: the ASSIGNED agent serves', async () => {
    const database = databaseFake();
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };


    await transferirAgenteDaConversa(database.pool, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      agenteDestinoId: AGENT_AUTOMATION,
      motivo: 'pedido_do_operador',
      solicitadoPor: USER,
    });
    expect(database.conversa.active_ai_agent_id).toBe(AGENT_AUTOMATION);
    expect(database.conversa.active_intent).toBe('automacao');

    expect(database.conversa.active_agent_transfer_at).toBe(database.conversa.active_agent_set_at);
    expect(passagemExplicitaPendente(database.conversa.active_agent_set_at, database.conversa.active_agent_transfer_at)).toBe(true);


    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.93 });
    const turn2 = await resolveConversationTurn(database.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent, log));

    expect(classifyIntent).toHaveBeenCalled();

    expect(turn2.outcome).toBe('sticky');
    expect(turn2.config?.agentId).toBe(AGENT_AUTOMATION);
    expect(log.info).toHaveBeenCalledWith(
      expect.stringContaining('passagem explícita segurou o agente'),
      expect.objectContaining({ agentePassadoId: AGENT_AUTOMATION, intentDoClassificador: 'vendas' }),
    );
  });

  it('turn 3 after assigned-agent service: classifier resumes control; router does not become inert', async () => {
    const databaseLocal = databaseFake();
    await transferirAgenteDaConversa(databaseLocal.pool, {
      organizationId: ORG, conversationId: CONVERSATION, agenteDestinoId: AGENT_AUTOMATION,
      motivo: 'pedido_do_operador', solicitadoPor: USER,
    });
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.93 });

    const turn2 = await resolveConversationTurn(databaseLocal.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent));
    expect(turn2.config?.agentId).toBe(AGENT_AUTOMATION);

    await databaseLocal.persistirStickyDoTurno(turn2.config!.agentId, turn2.intentName);
    expect(passagemExplicitaPendente(databaseLocal.conversa.active_agent_set_at, databaseLocal.conversa.active_agent_transfer_at)).toBe(false);


    const turn3 = await resolveConversationTurn(databaseLocal.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent));
    expect(turn3.outcome).toBe('reclassified');
    expect(turn3.config?.agentId).toBe(AGENT_SALES);
  });

  it('control: WITHOUT explicit handoff, next turn reclassifies normally', async () => {
    const databaseLocal2 = databaseFake();

    databaseLocal2.conversa.active_ai_agent_id = AGENT_AUTOMATION;
    databaseLocal2.conversa.active_intent = 'automacao';
    databaseLocal2.conversa.active_agent_set_at = new Date(Date.UTC(2026, 10, 12, 12, 0, 0)).toISOString();
    expect(passagemExplicitaPendente(databaseLocal2.conversa.active_agent_set_at, databaseLocal2.conversa.active_agent_transfer_at)).toBe(false);

    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.93 });
    const turn = await resolveConversationTurn(databaseLocal2.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent));
    expect(turn.outcome).toBe('reclassified');
    expect(turn.config?.agentId).toBe(AGENT_SALES);
  });

  it('ARCHIVED conversation: handoff survives; the turn never reads `status` to undo it', async () => {
    const databaseLocal3 = databaseFake({ status: 'archived' });
    await transferirAgenteDaConversa(databaseLocal3.pool, {
      organizationId: ORG, conversationId: CONVERSATION, agenteDestinoId: AGENT_AUTOMATION,
      motivo: 'pedido_do_operador', solicitadoPor: USER,
    });
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.93 });

    const turnLocal = await resolveConversationTurn(databaseLocal3.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent));
    expect(databaseLocal3.conversa.status).toBe('archived');
    expect(turnLocal.outcome).toBe('sticky');
    expect(turnLocal.config?.agentId).toBe(AGENT_AUTOMATION);
  });

  it('destination agent DISABLED and removed from router: no handoff to retain; normal rules apply', async () => {
    const databaseLocal4 = databaseFake();
    await transferirAgenteDaConversa(databaseLocal4.pool, {
      organizationId: ORG, conversationId: CONVERSATION, agenteDestinoId: AGENT_AUTOMATION,
      motivo: 'pedido_do_operador', solicitadoPor: USER,
    });


    vi.mocked(loadActiveRouter).mockResolvedValue(router({
      members: [{ agentId: AGENT_SALES, intentName: 'vendas', intentDescription: 'quer comprar', examples: [] }],
    }));
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.93 });

    const turnLocal2 = await resolveConversationTurn(databaseLocal4.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent));
    expect(turnLocal2.outcome).toBe('classified');
    expect(turnLocal2.config?.agentId).toBe(AGENT_SALES);
  });

  it('destination agent PAUSED after handoff: classifier applies instead of silencing the conversation', async () => {
    const databaseLocal5 = databaseFake();
    await transferirAgenteDaConversa(databaseLocal5.pool, {
      organizationId: ORG, conversationId: CONVERSATION, agenteDestinoId: AGENT_AUTOMATION,
      motivo: 'pedido_do_operador', solicitadoPor: USER,
    });
    vi.mocked(loadPublishedAgentConfigById).mockImplementation(async (_db, _org, id) =>
      published(id, id === AGENT_AUTOMATION ? { pausedAt: '2026-11-12T12:30:00.000Z' } : {}),
    );
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.93 });

    const turnLocal3 = await resolveConversationTurn(databaseLocal5.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent, log));
    expect(turnLocal3.outcome).toBe('reclassified');
    expect(turnLocal3.config?.agentId).toBe(AGENT_SALES);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('a passagem explícita não segura o agente'),
      expect.objectContaining({ agentePassadoId: AGENT_AUTOMATION, motivo: 'pausado' }),
    );
  });

  it('LOW-confidence verdict: already sticky under rule 2, not retained by handoff', async () => {
    const databaseLocal6 = databaseFake();
    await transferirAgenteDaConversa(databaseLocal6.pool, {
      organizationId: ORG, conversationId: CONVERSATION, agenteDestinoId: AGENT_AUTOMATION,
      motivo: 'pedido_do_operador', solicitadoPor: USER,
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.4 });

    const turnLocal4 = await resolveConversationTurn(databaseLocal6.pool, {} as never, inputOfTurn, depsOfTurn(classifyIntent, log));
    expect(turnLocal4.outcome).toBe('sticky');
    expect(turnLocal4.config?.agentId).toBe(AGENT_AUTOMATION);


    expect(log.info).not.toHaveBeenCalledWith(
      expect.stringContaining('passagem explícita segurou o agente'),
      expect.anything(),
    );
  });

  it('pure rule: `destinoDoVeredito` retains the member for pending handoff, otherwise reclassifies', () => {
    const r = router();
    const memberPast = r.members.find((m) => m.agentId === AGENT_AUTOMATION)!;
    const verdict = { intentName: 'vendas', confidence: 0.93 };

    const withoutHandoff = destinoDoVeredito(r, memberPast, 'automacao', verdict);
    expect(withoutHandoff.outcome).toBe('reclassified');
    expect(withoutHandoff.membro?.agentId).toBe(AGENT_SALES);

    const withHandoff = destinoDoVeredito(r, memberPast, 'automacao', verdict, true);
    expect(withHandoff.outcome).toBe('sticky');
    expect(withHandoff.membro?.agentId).toBe(AGENT_AUTOMATION);
    expect(withHandoff).toMatchObject({ intentName: 'automacao', confidence: 0.93 });
  });

  it('marker requires BOTH non-null timestamps at the same instant', () => {
    const t = '2026-11-12T13:00:01.000Z';
    expect(passagemExplicitaPendente(t, t)).toBe(true);
    expect(passagemExplicitaPendente(t, '2026-11-12T13:00:02.000Z')).toBe(false);
    expect(passagemExplicitaPendente(null, t)).toBe(false);
    expect(passagemExplicitaPendente(t, null)).toBe(false);
    expect(passagemExplicitaPendente(null, null)).toBe(false);
  });

  it('source fence: turn still rewrites `active_agent_set_at`, consuming the marker', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'),
      'utf8',
    );
    expect(source).toContain('set active_ai_agent_id = $3, active_intent = $4, active_agent_set_at = now()');
  });
});
