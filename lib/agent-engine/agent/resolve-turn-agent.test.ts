import { describe, expect, it, vi } from 'vitest';

import type { EstadoDaTarefa } from '@/lib/ai/decisao/config';
import type { EscolhaDoJev, JevNoRoteador } from '@/lib/ai/decisao/roteador';

import { destinationAgent, verdictDestination, resolveConversationTurn, resolveTurnAgent } from './resolve-turn-agent';
import type { PublishedAgentConfig } from './agent-config';
import type { IntentVerdict } from './intent-classifier';
import type { LoadedRouter } from './router-config';


function fakeConfig(agentId: string): PublishedAgentConfig {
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
  operatorToolIds: [], pipelineIds: [],
  agentCreatedBy: null,
  vozEnabled: false,
  vozQuando: 'espelhar',
  };
}

const members = [
  { agentId: 'agent-vendas', intentName: 'vendas', intentDescription: 'quer comprar', examples: [] },
  { agentId: 'agent-suporte', intentName: 'suporte', intentDescription: 'problema técnico', examples: [] },
];

function router(overrides: Partial<LoadedRouter> = {}): LoadedRouter {
  return {
    id: 'router-1',
    name: 'R',
    classifierModel: 'claude-haiku-4-5',
    classifierProvider: null,
    sticky: true,
    minConfidence: 0.6,
    fallbackAgentId: null,
    members,
    ...overrides,
  };
}


function idAwareLoader() {
  return vi.fn(async (_db: unknown, _org: unknown, id: string) => fakeConfig(id));
}

const baseInput = {
  tenantId: 'org-1',
  leadId: 'lead-1',
  jobId: 'job-1',
  channelSessionId: 'sess-1',
  conversationId: 'conv-1',
};

function jevFake(state: EstadoDaTarefa = 'desligada', selection: Promise<EscolhaDoJev | null> = Promise.resolve(null), mode: 'comparacao' | 'sob_demanda' = 'comparacao') {
  const jev = { estado: Promise.resolve(state), escolha: selection, modo: Promise.resolve(mode), observar: vi.fn<JevNoRoteador['observar']>() };
  return { jev, consultarJev: vi.fn((): JevNoRoteador => jev) };
}

function makeDeps(overrides: {
  loadActiveRouter?: ReturnType<typeof vi.fn>;
  loadPublishedAgentConfigById?: ReturnType<typeof vi.fn>;
  loadPublishedAgentConfig?: ReturnType<typeof vi.fn>;
  classifyIntent?: ReturnType<typeof vi.fn>;
  carregarFatosDoCrmDoContato?: ReturnType<typeof vi.fn>;
  consultarJev?: ReturnType<typeof vi.fn>;
  temIaDeSempre?: ReturnType<typeof vi.fn>;
  agenteDaCampanha?: ReturnType<typeof vi.fn>;
}) {
  return {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    loadActiveRouter: overrides.loadActiveRouter ?? vi.fn(),
    loadPublishedAgentConfigById: overrides.loadPublishedAgentConfigById ?? vi.fn(),
    loadPublishedAgentConfig: overrides.loadPublishedAgentConfig ?? vi.fn(),
    classifyIntent: overrides.classifyIntent ?? vi.fn(),
    carregarFatosDoCrmDoContato: overrides.carregarFatosDoCrmDoContato ?? vi.fn().mockResolvedValue({
      fatos: { funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 }, motivo: null,
    }),
    consultarJev: overrides.consultarJev ?? jevFake().consultarJev,

    temIaDeSempre: overrides.temIaDeSempre ?? vi.fn().mockResolvedValue(true),
    ...(overrides.agenteDaCampanha ? { agenteDaCampanha: overrides.agenteDaCampanha } : {}),
  } as never;
}

describe('resolveTurnAgent', () => {
  it('1. channel without router → no_router; uses loadPublishedAgentConfig by session', async () => {
    const loadActiveRouter = vi.fn().mockResolvedValue(null);
    const loadPublishedAgentConfig = vi.fn().mockResolvedValue(fakeConfig('agent-sessao'));
    const classifyIntent = vi.fn();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'oi', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, loadPublishedAgentConfig, classifyIntent }));
    expect(out.outcome).toBe('no_router');
    expect(out.config?.agentId).toBe('agent-sessao');
    expect(out.routerId).toBeNull();
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it('2. router + high-confidence classification → classified, intent agent config', async () => {
    const r = router({ sticky: false });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('classified');
    expect(out.config?.agentId).toBe('agent-vendas');
    expect(out.intentName).toBe('vendas');
    expect(out.confidence).toBe(0.9);
  });

  it('#3917: turn passes CRM facts to classifier; log includes only counts', async () => {
    const facts = {
      funis: [{ funil: 'Experiência', etapas: ['Pós-viagem'] }],
      etiquetas: ['viagem-fechada'],
      funisOmitidos: 0,
      etiquetasOmitidas: 0,
    };
    const loadFactsOfCrmOfContact = vi.fn().mockResolvedValue({ fatos: facts, motivo: null });
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'pos_venda', confidence: 0.9 });
    const deps = makeDeps({
      loadActiveRouter: vi.fn().mockResolvedValue(router({ sticky: false })),
      classifyIntent,
      loadPublishedAgentConfigById: idAwareLoader(),
      carregarFatosDoCrmDoContato: loadFactsOfCrmOfContact,
    });
    await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'Bom dia! Tudo bem?', stickyAgentId: null, stickyIntent: null },
      deps);
    expect(loadFactsOfCrmOfContact).toHaveBeenCalledWith({}, 'org-1', 'lead-1');
    expect(classifyIntent.mock.calls[0]![2]).toMatchObject({ fatosDoCrm: facts });
    const log = deps as unknown as { log: { info: ReturnType<typeof vi.fn> } };
    const row = log.log.info.mock.calls.find((c) => String(c[0]).includes('#3917'));
    expect(row?.[1]).toMatchObject({ funis: 1, etapas: 1, etiquetas: 1 });
    // PII não vai para o log: nem o nome da etiqueta, nem o do funil.
    expect(JSON.stringify(log.log.info.mock.calls)).not.toContain('viagem-fechada');
    expect(JSON.stringify(log.log.info.mock.calls)).not.toContain('Experiência');
  });

  it('#3917: failed fact reads do NOT change routing; classifies without facts', async () => {
    const loadFactsOfCrmOfContactLocal = vi.fn().mockResolvedValue({
      fatos: { funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 },
      motivo: 'falha_na_leitura',
    });
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const deps = makeDeps({
      loadActiveRouter: vi.fn().mockResolvedValue(router({ sticky: false })),
      classifyIntent,
      loadPublishedAgentConfigById: idAwareLoader(),
      carregarFatosDoCrmDoContato: loadFactsOfCrmOfContactLocal,
    });
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      deps);
    expect(out.outcome).toBe('classified');
    expect(out.config?.agentId).toBe('agent-vendas');
    expect(classifyIntent.mock.calls[0]![2]).toMatchObject({
      fatosDoCrm: { funis: [], etiquetas: [] },
    });
    const log = deps as unknown as { log: { warn: ReturnType<typeof vi.fn> } };
    const notice = log.log.warn.mock.calls.find((c) => String(c[0]).includes('#3917'));
    expect(notice?.[1]).toMatchObject({ motivo: 'falha_na_leitura' });
  });

  it('3. sticky + same intent → sticky, NO agent change', async () => {
    const r = router();
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'mais uma pergunta sobre preço', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('sticky');
    expect(out.config?.agentId).toBe('agent-vendas');
    expect(loadPublishedAgentConfigById).toHaveBeenCalledWith({}, 'org-1', 'agent-vendas');
  });

  it('member script starts from the currently matched intent, never sticky', async () => {
    const withScript = [
      { ...members[0]!, flowPointerId: 'roteiro-vendas' },
      { ...members[1]!, flowPointerId: 'roteiro-suporte' },
    ];
    const loadPublishedAgentConfigById = idAwareLoader();
    const classified = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router({ sticky: false, members: withScript })),
        classifyIntent: vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 }),
        loadPublishedAgentConfigById,
      }));
    expect(classified.outcome).toBe('classified');
    expect(classified.flowPointerId).toBe('roteiro-vendas');

    const sticky = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'e o preço?', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router({ members: withScript })),
        classifyIntent: vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 }),
        loadPublishedAgentConfigById,
      }));
    expect(sticky.outcome).toBe('sticky');
    expect(sticky.flowPointerId).toBeNull();
  });

  it('4. sticky + different intent with confidence >= min → reclassified, changes agent', async () => {
    const r = router();
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'suporte', confidence: 0.8 });
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'na verdade tenho um problema técnico', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('reclassified');
    expect(out.config?.agentId).toBe('agent-suporte');
    expect(out.intentName).toBe('suporte');
  });

  it('#4363: automatic change tells the new agent WHO passed the inherited conversation', async () => {
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'na verdade tenho um problema técnico', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router()),
        classifyIntent: vi.fn().mockResolvedValue({ intentName: 'suporte', confidence: 0.8 }),
        loadPublishedAgentConfigById: idAwareLoader(),
      }));
    expect(out.outcome).toBe('reclassified');
    expect(out.passagemRecebida).toEqual({ agenteAnteriorId: 'agent-vendas', agenteAnteriorNome: 'agent-vendas' });
  });

  it('#4363 control: no change (sticky) means no handoff to announce', async () => {
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'e o preço?', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router()),
        classifyIntent: vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 }),
        loadPublishedAgentConfigById: idAwareLoader(),
      }));
    expect(out.outcome).toBe('sticky');
    expect(out.passagemRecebida).toBeUndefined();
  });


  it('5. sticky + different intent with confidence BELOW min → sticky, no change', async () => {
    const r = router();
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'suporte', confidence: 0.4 });
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'hmm será que...', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('sticky');
    expect(out.config?.agentId).toBe('agent-vendas');
  });

  it('6. classifier failure (null) + configured fallback → classifier_failed, fallback config', async () => {
    const r = router({ sticky: false, fallbackAgentId: 'agent-fallback' });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue(null);
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'algo incompreensível', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('classifier_failed');
    expect(out.config?.agentId).toBe('agent-fallback');
  });

  it('7. no match + NO fallback → no_match, but SESSION\'S PUBLISHED agent serves', async () => {
    const r = router({ sticky: false, fallbackAgentId: null });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: null, confidence: 0.1 });
    const loadPublishedAgentConfigById = vi.fn();
    const loadPublishedAgentConfig = vi.fn().mockResolvedValue(fakeConfig('agent-da-sessao'));
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'blablabla', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById, loadPublishedAgentConfig }));

    expect(out.outcome).toBe('no_match');

    expect(out.config?.agentId).toBe('agent-da-sessao');
    expect(loadPublishedAgentConfigById).not.toHaveBeenCalled();
  });

  it('8. null signal (follow-up) → never calls classifyIntent; uses sticky if available', async () => {
    const r = router();
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn();
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: null, stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(classifyIntent).not.toHaveBeenCalled();
    expect(out.outcome).toBe('sticky');
    expect(out.config?.agentId).toBe('agent-vendas');
  });

  it('9. error AFTER router loads without sender rules does not crash turn; uses current loadPublishedAgentConfig', async () => {
    const loadActiveRouter = vi.fn().mockResolvedValue(router());
    const loadPublishedAgentConfig = vi.fn().mockResolvedValue(fakeConfig('agent-sessao'));
    const agentFromCampaign = vi.fn().mockRejectedValue(new Error('db timeout'));
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'oi', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, loadPublishedAgentConfig, agenteDaCampanha: agentFromCampaign }));
    expect(agentFromCampaign).toHaveBeenCalled();
    expect(out.outcome).toBe('classifier_failed');
    expect(out.config?.agentId).toBe('agent-sessao');
  });

  it('9b. router LOAD failure (e.g. database unavailable) cannot use session agent without knowing sender rules', async () => {
    const loadActiveRouter = vi.fn().mockRejectedValue(new Error('db timeout'));
    const loadPublishedAgentConfig = vi.fn().mockResolvedValue(fakeConfig('agent-sessao'));
    await expect(resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'oi', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, loadPublishedAgentConfig }))).rejects.toThrow('db timeout');
    expect(loadPublishedAgentConfig).not.toHaveBeenCalled();
  });

  it('10. sticky + classifier returns null → retains sticky agent (review T4 finding 1)', async () => {
    const r = router();
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue(null);
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'timeout do classificador não pode trocar quem atende', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('sticky');
    expect(out.config?.agentId).toBe('agent-vendas');
  });

  it('11. classified with low confidence BUT fallback exists → fallback outcome (previously uncovered, finding 3)', async () => {
    const r = router({ sticky: false, fallbackAgentId: 'agent-fallback' });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.2 });
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'talvez eu queira comprar', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('fallback');
    expect(out.config?.agentId).toBe('agent-fallback');
  });

  it('12. null signal, NO sticky, WITH fallback → fallback outcome (rule 6, uncovered branch)', async () => {
    const r = router({ sticky: false, fallbackAgentId: 'agent-fallback' });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn();
    const loadPublishedAgentConfigById = idAwareLoader();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: null, stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(classifyIntent).not.toHaveBeenCalled();
    expect(out.outcome).toBe('fallback');
    expect(out.config?.agentId).toBe('agent-fallback');
  });

  it('13. matched agent without published version → router fallback with honest outcome (finding 4)', async () => {
    const r = router({ sticky: false, fallbackAgentId: 'agent-fallback' });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });

    const loadPublishedAgentConfigById = vi.fn(async (_db: unknown, _org: unknown, id: string) =>
      id === 'agent-vendas' ? null : fakeConfig(id));
    const warn = vi.fn();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      { log: { info: vi.fn(), warn, error: vi.fn() }, loadActiveRouter, classifyIntent, loadPublishedAgentConfigById } as never);

    expect(out.outcome).toBe('fallback');
    expect(out.config?.agentId).toBe('agent-fallback');
    expect(warn).toHaveBeenCalled();
  });

  it('14. matched agent AND fallback lack published versions → null config, honest no_match outcome', async () => {
    const r = router({ sticky: false, fallbackAgentId: 'agent-fallback' });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const loadPublishedAgentConfigById = vi.fn().mockResolvedValue(null);
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));
    expect(out.outcome).toBe('no_match');
    expect(out.config).toBeNull();
  });

  it('15. ACTIVE router with ZERO members and no fallback does NOT hijack session (measured 2026-08-18)', async () => {
    const r = router({ sticky: false, members: [], fallbackAgentId: null });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue(null);
    const loadPublishedAgentConfig = vi.fn().mockResolvedValue(fakeConfig('agent-publicado'));
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'Oi', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfig }));
    expect(out.config?.agentId).toBe('agent-publicado');
    expect(out.outcome).toBe('classifier_failed');
  });

  it('16. router without fallback AND session without published agent → null generic config with warning', async () => {
    const r = router({ sticky: false, fallbackAgentId: null });
    const loadActiveRouter = vi.fn().mockResolvedValue(r);
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: null, confidence: 0.1 });
    const loadPublishedAgentConfig = vi.fn().mockResolvedValue(null);
    const warn = vi.fn();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'blablabla', stickyAgentId: null, stickyIntent: null },
      { log: { info: vi.fn(), warn, error: vi.fn() }, loadActiveRouter, classifyIntent, loadPublishedAgentConfig } as never);
    expect(out.config).toBeNull();
    expect(out.outcome).toBe('no_match');
    expect(warn).toHaveBeenCalled();
  });
});

describe('resolveConversationTurn — short classifier context', () => {
  type SignalRowMock = {
    id: string;
    body: string | null;
    type?: string;
    media_url?: string | null;
    media_storage_path?: string | null;
    media_derived_text?: string | null;
  };
  type ContextoMock = {
    direction: string;
    body: string;
    type?: string;
    media_url?: string | null;
    media_storage_path?: string | null;
    media_derived_text?: string | null;
  };

  function fakeDb(signalRow: SignalRowMock | null, contextDesc: ContextoMock[]) {
    return {
      query: vi.fn(async (sql: string, _values: unknown[]) => {
        if (sql.includes('from conversations')) return { rows: [{ active_ai_agent_id: 'agent-vendas', active_intent: 'vendas' }] };
        if (sql.includes('id<>$3')) return { rows: contextDesc };
        return { rows: signalRow ? [signalRow] : [] };
      }),
    };
  }
  function deps(queryJev?: ReturnType<typeof vi.fn>) {
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    return {
      classifyIntent,
      deps: makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router()),
        loadPublishedAgentConfigById: idAwareLoader(),
        classifyIntent,
        consultarJev: queryJev,
      }),
    };
  }

  it('passes earlier messages chronologically, excluding current message and scoped by organization', async () => {
    const db = fakeDb({ id: 'msg-atual', body: 'Primeira' }, [
      { direction: 'outbound', body: 'Qual data prefere: a primeira ou a segunda?' },
      { direction: 'inbound', body: 'Quero marcar uma consulta' },
    ]);
    const { classifyIntent, deps: d } = deps();
    const out = await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, d);

    expect(out.outcome).toBe('sticky');
    const [sql, values] = db.query.mock.calls.find(([q]) => q.includes('id<>$3'))!;
    expect(sql).toContain('organization_id=$1 and conversation_id=$2');
    expect(values).toEqual(['org-1', 'conv-1', 'msg-atual', 16]);
    expect(classifyIntent.mock.calls[0]![2]).toMatchObject({
      signal: 'Primeira',
      recentMessages: [
        { direction: 'inbound', body: 'Quero marcar uma consulta' },
        { direction: 'outbound', body: 'Qual data prefere: a primeira ou a segunda?' },
      ],
    });
  });

  it('without inbound (follow-up), neither queries context nor classifies', async () => {
    const db = fakeDb(null, []);
    const { classifyIntent, deps: d } = deps();
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: false }, d);
    expect(db.query.mock.calls.some(([q]) => q.includes('from messages'))).toBe(false);
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it('transcribed audio classifies using composed transcription text as signal', async () => {
    const db = fakeDb(
      { id: 'msg-audio', body: null, type: 'audio', media_storage_path: 'p0', media_derived_text: 'Que dia você teria vaga para a consulta?' },
      [],
    );
    const { classifyIntent, deps: d } = deps();
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, d);
    expect(classifyIntent).toHaveBeenCalled();
    const args = classifyIntent.mock.calls[0]![2];
    expect(args.signal).toContain('Que dia você teria vaga para a consulta?');
  });

  it('untranscribed audio retains sticky agent as before; classifier does not run', async () => {
    const db = fakeDb({ id: 'msg-audio', body: null, type: 'audio', media_storage_path: 'p0' }, []);
    const { classifyIntent, deps: d } = deps();
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, d);
    expect(db.query.mock.calls.some(([q]) => q.includes('id<>$3'))).toBe(false);
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it('short context includes earlier media transcription', async () => {
    const db = fakeDb(
      { id: 'msg-audio', body: null, type: 'audio', media_storage_path: 'p0', media_derived_text: 'Quero marcar uma consulta' },
      [
        { direction: 'outbound', body: 'Qual data prefere?' },
        { direction: 'inbound', body: 'x', type: 'audio', media_storage_path: 'p1', media_derived_text: 'Pode ser amanhã' },
      ],
    );
    const { classifyIntent, deps: d } = deps();
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, d);
    const recent = classifyIntent.mock.calls[0]![2].recentMessages;

    expect(recent).toEqual([
      { direction: 'inbound', body: expect.stringContaining('Pode ser amanhã') },
      { direction: 'outbound', body: 'Qual data prefere?' },
    ]);
  });

  it('typed text is unchanged: signal and Jev input are the body', async () => {
    const queryJevLocal = vi.fn().mockReturnValue({
      estado: Promise.resolve('desligada'),
      escolha: Promise.resolve(null),
      observar: vi.fn(),
    });
    const db = fakeDb({ id: 'msg-texto', body: 'Quero marcar uma consulta' }, []);
    const { classifyIntent, deps: d } = deps(queryJevLocal);
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, d);
    expect(classifyIntent.mock.calls[0]![2].signal).toBe('Quero marcar uma consulta');
    const input = queryJevLocal.mock.calls[0]![1] as unknown as { mensagem: string };
    expect(input.mensagem).toBe('Quero marcar uma consulta');
  });

  it('transcribed audio gives Jev only typed text (empty), never transcription (R4)', async () => {
    const queryJevLocal2 = vi.fn().mockReturnValue({
      estado: Promise.resolve('desligada'),
      escolha: Promise.resolve(null),
      observar: vi.fn(),
    });
    const db = fakeDb(
      { id: 'msg-audio', body: null, type: 'audio', media_storage_path: 'p0', media_derived_text: 'Que dia tem vaga?' },
      [],
    );
    const { deps: d } = deps(queryJevLocal2);
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, d);
    expect(queryJevLocal2).toHaveBeenCalled();
    const inputLocal = queryJevLocal2.mock.calls[0]![1] as unknown as { mensagem: string };
    expect(inputLocal.mensagem).toBe('');
  });
});

function selectionLocal(intentName: string | null, confidence: number, stateLocal: 'observando' | 'decidindo'): EscolhaDoJev {
  return {
    estado: stateLocal,
    veredito: { intentName, confidence },
    confianca: 0.9,
    modelo: 'jev-1.13.0',
    tokensDeEntrada: 400,
    tokensDeSaida: 3,
    latenciaMs: 300,
  };
}


function deferred<T>() {
  let resolveLocal!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolveLocal = r;
  });
  return { promessa: promise, resolver: resolveLocal };
}

describe('Jev in the router (Jev wave 2, block 2.2)', () => {
  const withoutSticky = { ...baseInput, signal: 'meu pedido não chegou', stickyAgentId: null, stickyIntent: null };

  async function run(opts: {
    daIa: IntentVerdict | null;
    jev: ReturnType<typeof jevFake>;
    entrada?: Parameters<typeof resolveTurnAgent>[2];
    r?: LoadedRouter;
    temIaDeSempre?: ReturnType<typeof vi.fn>;
  }) {
    const classifyIntent = vi.fn().mockResolvedValue(opts.daIa);
    const out = await resolveTurnAgent({} as never, {} as never, opts.entrada ?? withoutSticky, makeDeps({
      loadActiveRouter: vi.fn().mockResolvedValue(opts.r ?? router({ fallbackAgentId: 'agent-reserva' })),
      loadPublishedAgentConfigById: idAwareLoader(),
      classifyIntent,
      consultarJev: opts.jev.consultarJev,
      ...(opts.temIaDeSempre ? { temIaDeSempre: opts.temIaDeSempre } : {}),
    }));
    return { out, classifyIntent };
  }

  it('asks IN PARALLEL: Jev starts before the regular AI replies, using the message alone', async () => {
    const jev = jevFake('observando');
    const classifyIntent = vi.fn(async () => {

      expect(jev.consultarJev).toHaveBeenCalledOnce();
      return { intentName: 'vendas', confidence: 0.9 };
    });
    await resolveTurnAgent({} as never, {} as never, { ...withoutSticky, recentMessages: [{ direction: 'outbound', body: 'contexto' }] }, makeDeps({
      loadActiveRouter: vi.fn().mockResolvedValue(router()),
      loadPublishedAgentConfigById: idAwareLoader(),
      classifyIntent,
      consultarJev: jev.consultarJev,
    }));
    expect(classifyIntent).toHaveBeenCalledOnce();
    const [, inputLocal2] = jev.consultarJev.mock.calls[0]! as unknown as [unknown, Record<string, unknown>];

    const { fatosDoCrmDoTurno: factsOfCrmOfTurn, ...withoutFacts } = inputLocal2 as Record<string, unknown> & {
      fatosDoCrmDoTurno?: unknown;
    };
    expect(withoutFacts).toEqual({
      organizationId: 'org-1',
      mensagem: 'meu pedido não chegou',
      membros: members,
      contactId: 'lead-1',
      jobId: 'job-1',
    });


    expect(typeof factsOfCrmOfTurn).toBe('function');
  });

  it('observing: turn does NOT await Jev; regular AI applies, observation emits on Jev reply', async () => {
    const slow = deferred<EscolhaDoJev | null>();
    const jev = jevFake('observando', slow.promessa);


    const { out } = await run({ daIa: { intentName: 'vendas', confidence: 0.9 }, jev });
    expect(out.outcome).toBe('classified');
    expect(out.config?.agentId).toBe('agent-vendas');
    expect(jev.jev.observar).toHaveBeenCalledOnce();
    expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({
      vereditoDaIa: { intentName: 'vendas', confidence: 0.9 },
      decidiu: false,
      aIaCobriu: false,
      conversationId: 'conv-1',
    });
    slow.resolver(selectionLocal('suporte', 0.95, 'observando'));
  });

  it('deciding: Jev selection applies with min_confidence on its probability', async () => {
    const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.8, 'decidindo')));
    const { out } = await run({ daIa: { intentName: 'vendas', confidence: 0.95 }, jev });
    expect(out.outcome).toBe('classified');
    expect(out.config?.agentId).toBe('agent-suporte');
    expect(out.intentName).toBe('suporte');
    expect(out.confidence).toBe(0.8);
    expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ decidiu: true });
  });

  it('deciding BELOW minimum probability: fallback uses the same regular-AI rule', async () => {
    const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.4, 'decidindo')));
    const { out } = await run({ daIa: { intentName: 'vendas', confidence: 0.95 }, jev });
    expect(out.outcome).toBe('fallback');
    expect(out.config?.agentId).toBe('agent-reserva');
  });

  it('deciding without a Jev response: regular AI is fallback', async () => {
    const jev = jevFake('decidindo', Promise.resolve(null));
    const { out } = await run({ daIa: { intentName: 'vendas', confidence: 0.95 }, jev });
    expect(out.config?.agentId).toBe('agent-vendas');

    expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ decidiu: false, aIaCobriu: true });
  });

  it('on demand: trusted Jev choice routes without calling regular AI', async () => {
    const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.9, 'decidindo')), 'sob_demanda');
    const { out, classifyIntent } = await run({ daIa: { intentName: 'vendas', confidence: 0.99 }, jev });
    expect(out.config?.agentId).toBe('agent-suporte');
    expect(classifyIntent).not.toHaveBeenCalled();
    expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ decidiu: true, vereditoDaIa: null });
  });

  it('on demand: failure or low confidence calls regular AI once', async () => {
    for (const reply of [null, selectionLocal('suporte', 0.3, 'decidindo')]) {
      const jev = jevFake('decidindo', Promise.resolve(reply), 'sob_demanda');
      const { out, classifyIntent } = await run({ daIa: { intentName: 'vendas', confidence: 0.95 }, jev });
      expect(out.config?.agentId).toBe('agent-vendas');
      expect(classifyIntent).toHaveBeenCalledOnce();
      expect(jev.jev.observar.mock.calls[0]![0].vereditoDaIa).toBeNull();
    }
  });

  describe('decision B (doc 89) — on demand only where the company has regular AI', () => {
    it('without regular AI, on demand stays off: compares, then uses today\'s rule if AI is absent', async () => {
      const hasAi = vi.fn().mockResolvedValue(false);
      const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.99, 'decidindo')), 'sob_demanda');
      const { out, classifyIntent } = await run({ daIa: null, jev, temIaDeSempre: hasAi });

      expect(classifyIntent).toHaveBeenCalledOnce();
      expect(out.outcome).toBe('classifier_failed');
      expect(out.config?.agentId).toBe('agent-reserva');
      expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ decidiu: false });

      expect(hasAi.mock.calls[0]![2]).toBe(withoutSticky.tenantId);
    });

    it('with regular AI, the same request routes through Jev without calling it', async () => {
      const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.99, 'decidindo')), 'sob_demanda');
      const { out, classifyIntent } = await run({ daIa: null, jev, temIaDeSempre: vi.fn().mockResolvedValue(true) });
      expect(classifyIntent).not.toHaveBeenCalled();
      expect(out.config?.agentId).toBe('agent-suporte');
    });

    it('comparison mode does not even ask', async () => {
      const hasAiLocal = vi.fn().mockResolvedValue(true);
      const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.99, 'decidindo')));
      await run({ daIa: { intentName: 'vendas', confidence: 0.95 }, jev, temIaDeSempre: hasAiLocal });
      expect(hasAiLocal).not.toHaveBeenCalled();
    });
  });

  describe('R2 — without regular AI, today\'s rule applies, NEVER Jev', () => {
    it('no sticky: classifier_failed and fallback; turn does not await Jev', async () => {
      const slowLocal = deferred<EscolhaDoJev | null>();
      const jev = jevFake('decidindo', slowLocal.promessa);
      const { out } = await run({ daIa: null, jev });
      expect(out.outcome).toBe('classifier_failed');
      expect(out.config?.agentId).toBe('agent-reserva');

      expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ vereditoDaIa: null, decidiu: false, aIaCobriu: false });
      slowLocal.resolver(selectionLocal('suporte', 0.99, 'decidindo'));
    });

    it('with sticky: retains previous agent even if deciding Jev confidently picks another intent', async () => {
      const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.99, 'decidindo')));
      const { out } = await run({
        daIa: null,
        jev,
        entrada: { ...withoutSticky, stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      });
      expect(out.outcome).toBe('sticky');
      expect(out.config?.agentId).toBe('agent-vendas');
    });

    it('regular AI returns garbage: failure; deciding uses today\'s rule, not Jev', async () => {
      const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.8, 'decidindo')));
      const { out } = await run({ daIa: { intentName: null, confidence: 0, falhou: true }, jev });

      expect(out.config?.agentId).toBe('agent-reserva');
      expect(out.outcome).toBe('fallback');
      expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ vereditoDaIa: null, decidiu: false });
    });

    it('control: AI genuinely says "nenhuma": valid response; deciding uses Jev', async () => {
      const jev = jevFake('decidindo', Promise.resolve(selectionLocal('suporte', 0.8, 'decidindo')));
      const { out } = await run({ daIa: { intentName: null, confidence: 0.7 }, jev });
      expect(out.config?.agentId).toBe('agent-suporte');
      expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ decidiu: true });
    });
  });

  it('observation compares the FINAL AGENT: same-agent intents agree; minimum confidence leads to fallback', async () => {
    const r = router({
      fallbackAgentId: 'agent-reserva',
      members: [...members, { agentId: 'agent-vendas', intentName: 'orcamento', intentDescription: 'quer preço', examples: [] }],
    });
    const jev = jevFake('observando');
    await run({ daIa: { intentName: 'vendas', confidence: 0.9 }, jev, r });
    const { rotuloDe: labelOf } = jev.jev.observar.mock.calls[0]![0] as { rotuloDe: (v: { intentName: string | null; confidence: number }) => string };
    expect(labelOf({ intentName: 'orcamento', confidence: 0.9 })).toBe(labelOf({ intentName: 'vendas', confidence: 0.7 }));
    expect(labelOf({ intentName: 'vendas', confidence: 0.5 })).toBe('agent-reserva');
    expect(labelOf({ intentName: null, confidence: 0.99 })).toBe('agent-reserva');
    expect(labelOf({ intentName: 'suporte', confidence: 0.9 })).toBe('agent-suporte');
  });

  it('with sticky, observation uses sticky rules: uncertain short replies retain previous agent', async () => {
    const jev = jevFake('observando');
    await run({
      daIa: { intentName: 'vendas', confidence: 0.9 },
      jev,
      entrada: { ...withoutSticky, signal: 'sim', stickyAgentId: 'agent-suporte', stickyIntent: 'suporte' },
    });
    const { rotuloDe: labelOfLocal } = jev.jev.observar.mock.calls[0]![0] as { rotuloDe: (v: { intentName: string | null; confidence: number }) => string };
    expect(labelOfLocal({ intentName: null, confidence: 0.95 })).toBe('agent-suporte');
  });

  it('observation is tied to the message classified by the turn', async () => {
    const jev = jevFake('observando');
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('from conversations')) return { rows: [{ active_ai_agent_id: null, active_intent: null }] };
        if (sql.includes('id<>$3')) return { rows: [] };
        return { rows: [{ id: 'msg-atual', body: 'quero comprar' }] };
      }),
    };
    await resolveConversationTurn(db as never, {} as never, { ...baseInput, inbound: true }, makeDeps({
      loadActiveRouter: vi.fn().mockResolvedValue(router()),
      loadPublishedAgentConfigById: idAwareLoader(),
      classifyIntent: vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 }),
      consultarJev: jev.consultarJev,
    }));
    expect(jev.jev.observar.mock.calls[0]![0]).toMatchObject({ messageId: 'msg-atual', conversationId: 'conv-1' });
  });

  it('without a new message (follow-up), Jev is not queried', async () => {
    const jev = jevFake('observando');
    await run({ daIa: null, jev, entrada: { ...withoutSticky, signal: null } });
    expect(jev.consultarJev).not.toHaveBeenCalled();
  });
});

describe('destinoDoVeredito — single rule (rules 2 to 5 without loading agents)', () => {
  const r = router({ fallbackAgentId: 'agent-reserva' });
  const sticky = members[0];
  it.each([
    ['sem sticky, casou', undefined, null, { intentName: 'suporte', confidence: 0.9 }, 'classified', 'agent-suporte'],
    ['sem sticky, abaixo do mínimo', undefined, null, { intentName: 'suporte', confidence: 0.5 }, 'no_match', 'agent-reserva'],
    ['sem sticky, nenhuma', undefined, null, { intentName: null, confidence: 0.9 }, 'no_match', 'agent-reserva'],
    ['sem sticky, sem veredito', undefined, null, null, 'classifier_failed', 'agent-reserva'],
    ['sticky, outra intenção com certeza', sticky, 'vendas', { intentName: 'suporte', confidence: 0.9 }, 'reclassified', 'agent-suporte'],
    ['sticky, outra intenção sem certeza', sticky, 'vendas', { intentName: 'suporte', confidence: 0.5 }, 'sticky', 'agent-vendas'],
    ['sticky, a mesma intenção', sticky, 'vendas', { intentName: 'vendas', confidence: 0.9 }, 'sticky', 'agent-vendas'],
    ['sticky, sem veredito', sticky, 'vendas', null, 'sticky', 'agent-vendas'],

    ['sem sticky, intenção desconhecida', undefined, null, { intentName: 'financeiro', confidence: 0.99 }, 'no_match', 'agent-reserva'],
    ['sticky, intenção desconhecida', sticky, 'vendas', { intentName: 'financeiro', confidence: 0.99 }, 'sticky', 'agent-vendas'],
  ] as const)('%s', (_case, stickyMember, stickyIntent, verdict, outcome, agent) => {
    const d = verdictDestination(r, stickyMember, stickyIntent, verdict);
    expect(d.outcome).toBe(outcome);
    expect(destinationAgent(r, d)).toBe(agent);
  });

  it("no router fallback agent means session's published agent; 'fallback' label on both sides", () => {
    expect(destinationAgent(router(), verdictDestination(router(), undefined, null, null))).toBe('fallback');
  });
});


describe('2155 — pipeline destination in the matched intent', () => {
  const withDestination = [
    {
      ...members[0]!,
      destinationPipelineId: 'pipe-investimentos',
      destinationStageId: 'stage-investimentos-1',
    },
    members[1]!,
  ];

  it('classified → SAME previous agent AND intent destination pipeline/stage', async () => {
    const loadActiveRouter = vi.fn().mockResolvedValue(router({ sticky: false, members: withDestination }));
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const loadPublishedAgentConfigById = idAwareLoader();

    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quero investir', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));


    expect(out.outcome).toBe('classified');
    expect(out.config?.agentId).toBe('agent-vendas');
    expect(out.destinationPipelineId).toBe('pipe-investimentos');
    expect(out.destinationStageId).toBe('stage-investimentos-1');
  });

  it('sticky also carries the destination; card moves on the first message', async () => {
    const loadActiveRouter = vi.fn().mockResolvedValue(router({ sticky: true, members: withDestination }));
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const loadPublishedAgentConfigById = idAwareLoader();

    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'mais uma pergunta', stickyAgentId: 'agent-vendas', stickyIntent: 'vendas' },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));

    expect(out.outcome).toBe('sticky');
    expect(out.config?.agentId).toBe('agent-vendas');
    expect(out.destinationPipelineId).toBe('pipe-investimentos');

    expect(out.flowPointerId).toBeNull();
  });

  it('intent WITHOUT a declared destination → null; single-pipeline installations stay unchanged', async () => {
    const loadActiveRouter = vi.fn().mockResolvedValue(router({ sticky: false }));
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const loadPublishedAgentConfigById = idAwareLoader();

    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));

    expect(out.outcome).toBe('classified');
    expect(out.destinationPipelineId).toBeNull();
  });

  it("fallback path inherits NO intent destination", async () => {
    const loadActiveRouter = vi.fn().mockResolvedValue(router({ sticky: false, fallbackAgentId: 'agent-reserva', members: withDestination }));
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'inexistente', confidence: 0.99 });
    const loadPublishedAgentConfigById = idAwareLoader();

    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'oi', stickyAgentId: null, stickyIntent: null },
      makeDeps({ loadActiveRouter, classifyIntent, loadPublishedAgentConfigById }));

    expect(out.outcome).toBe('fallback');
    expect(out.config?.agentId).toBe('agent-reserva');
    expect(out.destinationPipelineId ?? null).toBeNull();
  });
});

describe('identity before intent and sticky', () => {
  const internal = '11111111-1111-4111-8111-111111111111';
  const audience = '22222222-2222-4222-8222-222222222222';
  const rules = [{ phone: '+5511999998888', agent_id: internal }];
  const cfg = {} as Parameters<typeof resolveTurnAgent>[1];
  it.each([
    ['+5511999998888', internal],
    ['+5511888887777', audience],
    [null, audience],
  ])('identifies %s without asking the model for a decision', async (phone, expected) => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ external_id: phone ? `false_${phone.slice(1)}@c.us_3EB0` : null }] }) } as unknown as Parameters<typeof resolveTurnAgent>[0];
    const classifyIntent = vi.fn();
    const queryJevLocal3 = vi.fn();
    const deps = makeDeps({ classifyIntent, consultarJev: queryJevLocal3, loadActiveRouter: vi.fn().mockResolvedValue(router({ senderRoutes: rules, fallbackAgentId: audience })), loadPublishedAgentConfigById: idAwareLoader() });
    const out = await resolveTurnAgent(db, cfg, { ...baseInput, signal: 'sou a secretária, meu número é +5511999998888', stickyAgentId: internal, stickyIntent: 'secretaria' }, deps);
    expect(out.config?.agentId).toBe(expected);
    expect(classifyIntent).not.toHaveBeenCalled();
    expect(queryJevLocal3).not.toHaveBeenCalled();
  });
  it('does not open the generic agent when the reserved agent is unavailable', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ external_id: 'false_5511999998888@c.us_3EB0' }] }) } as unknown as Parameters<typeof resolveTurnAgent>[0];
    const loadPublishedAgentConfig = vi.fn();
    const deps = makeDeps({ loadPublishedAgentConfig, loadActiveRouter: vi.fn().mockResolvedValue(router({ senderRoutes: rules, fallbackAgentId: audience })), loadPublishedAgentConfigById: vi.fn().mockResolvedValue(null) });
    await expect(resolveTurnAgent(db, cfg, { ...baseInput, signal: 'oi', stickyAgentId: null, stickyIntent: null }, deps)).rejects.toThrow('unpublished');
    expect(loadPublishedAgentConfig).not.toHaveBeenCalled();
  });
});

describe('#3917 — CRM facts belong to the TURN: one read for both paths', () => {
  const FACTS = {
    funis: [{ funil: 'Experiência', etapas: ['Pós-viagem'] }],
    etiquetas: ['viagem-fechada'],
    funisOmitidos: 0,
    etiquetasOmitidas: 0,
  };

  it('Jev receives the turn getter; a SINGLE read serves Jev and regular AI', async () => {
    const loadFactsOfCrmOfContactLocal2 = vi.fn().mockResolvedValue({ fatos: FACTS, motivo: null });
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    const { jev, consultarJev: queryJevLocal4 } = jevFake();
    const out = await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'Bom dia! Tudo bem?', stickyAgentId: null, stickyIntent: null },
      makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router({ sticky: false })),
        loadPublishedAgentConfigById: idAwareLoader(),
        classifyIntent,
        consultarJev: queryJevLocal4,
        carregarFatosDoCrmDoContato: loadFactsOfCrmOfContactLocal2,
      }));
    expect(out.outcome).toBe('classified');

    const inputOfJev = (queryJevLocal4.mock.calls[0] as unknown as [
      unknown,
      { fatosDoCrmDoTurno?: () => Promise<unknown> },
    ])[1]!;
    expect(typeof inputOfJev.fatosDoCrmDoTurno).toBe('function');



    await inputOfJev.fatosDoCrmDoTurno!();
    await inputOfJev.fatosDoCrmDoTurno!();
    expect(loadFactsOfCrmOfContactLocal2).toHaveBeenCalledTimes(1);

    expect(classifyIntent.mock.calls[0]![2]).toMatchObject({ fatosDoCrm: FACTS });
    expect(jev.observar).toHaveBeenCalled();
  });

  it('disabling the Jev task changes nothing: classification still receives facts', async () => {
    const loadFactsOfCrmOfContactLocal3 = vi.fn().mockResolvedValue({ fatos: FACTS, motivo: null });
    const classifyIntent = vi.fn().mockResolvedValue({ intentName: 'vendas', confidence: 0.9 });
    await resolveTurnAgent({} as never, {} as never,
      { ...baseInput, signal: 'quanto custa?', stickyAgentId: null, stickyIntent: null },
      makeDeps({
        loadActiveRouter: vi.fn().mockResolvedValue(router({ sticky: false })),
        loadPublishedAgentConfigById: idAwareLoader(),
        classifyIntent,
        carregarFatosDoCrmDoContato: loadFactsOfCrmOfContactLocal3,
      }));
    expect(loadFactsOfCrmOfContactLocal3).toHaveBeenCalledTimes(1);
    expect(classifyIntent.mock.calls[0]![2]).toMatchObject({ fatosDoCrm: FACTS });
  });
});
