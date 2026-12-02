import { describe, expect, it, vi } from 'vitest';

import { resolveTurnAgent } from '@/lib/agent-engine/agent/resolve-turn-agent';
import type { EscolhaDoNumero, PublishedAgentConfig } from '@/lib/agent-engine/agent/agent-config';
import type { IntentVerdict } from '@/lib/agent-engine/agent/intent-classifier';
import type { FatosDoContato, PublicoDoAgente } from '@/lib/agent-engine/agent/publico-do-gatilho';
import type { LoadedRouter, RouterMember } from '@/lib/agent-engine/agent/router-config';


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
    operatorToolIds: [],
    pipelineIds: [],
    agentCreatedBy: null,
    vozEnabled: false,
    vozQuando: 'espelhar',
  };
}

const input = {
  tenantId: 'org-1',
  leadId: 'contato-1',
  jobId: 'job-1',
  channelSessionId: 'sess-1',
  conversationId: 'conv-1',
  signal: 'meu contrato está errado',
  stickyAgentId: null,
  stickyIntent: null,
};


const CHOICE_WITH_TRACE: EscolhaDoNumero = {
  config: fakeConfig('suporte'),
  motivo: 'publico_liberou',
  rastro: {
    contatoAvaliado: true,
    escolhidoAgentId: 'suporte',
    candidatos: [
      {
        agentId: 'vendas',
        agentName: 'Vendedor',
        posicao: 0,
        pausado: false,
        semPublico: false,
        decisao: { passa: false, regra: 'barrado_por_etiqueta_excluida', valor: 'cliente ativo' },
      },
      {
        agentId: 'suporte',
        agentName: 'Suporte',
        posicao: 1,
        pausado: false,
        semPublico: false,
        decisao: { passa: true, regra: 'passou', valor: null },
      },
    ],
  },
};

function depsWith(choice: EscolhaDoNumero) {
  const info = vi.fn();
  return {
    deps: {
      log: { info, warn: vi.fn(), error: vi.fn() },
      loadActiveRouter: vi.fn().mockResolvedValue(null),
      escolherAgenteDoNumero: vi.fn().mockResolvedValue(choice),
    } as never,
    info,
  };
}

const rowTrace = (info: ReturnType<typeof vi.fn>) =>
  info.mock.calls.find((c) => String(c[0]).includes('público do agente'));

describe('audience trail in turn resolution (#3722)', () => {
  it('the resolution carries the trace of the selection (who was considered)', async () => {
    const { deps } = depsWith(CHOICE_WITH_TRACE);
    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(out.outcome).toBe('no_router');
    expect(out.config?.agentId).toBe('suporte');
    expect(out.rastroDoPublico).toEqual(CHOICE_WITH_TRACE.rastro);
  });

  it('the shift log names the barred candidate, the rule and the item — with fields, not phrase', async () => {
    const { deps, info } = depsWith(CHOICE_WITH_TRACE);
    await resolveTurnAgent({} as never, {} as never, input, deps);

    const call = rowTrace(info);
    expect(call, 'o turno tem de registrar quem foi considerado').toBeDefined();
    const fields = call![1] as {
      escolhido: string | null;
      contatoAvaliado: boolean;
      candidatos: Record<string, unknown>[];
    };
    expect(fields.escolhido).toBe('suporte');
    expect(fields.contatoAvaliado).toBe(true);
    expect(fields.candidatos).toEqual([
      {
        agente: 'Vendedor',
        posicao: 0,
        pausado: false,
        sem_publico: false,
        regra: 'barrado_por_etiqueta_excluida',
        valor: 'cliente ativo',
      },
      { agente: 'Suporte', posicao: 1, pausado: false, sem_publico: false, regra: 'passou', valor: null },
    ]);
  });

  it('the trail recorded in the log does not contain contact data — only the item DECLARED in the config', async () => {
    const { deps, info } = depsWith(CHOICE_WITH_TRACE);
    await resolveTurnAgent({} as never, {} as never, input, deps);

    const fields = rowTrace(info)![1] as Record<string, unknown>;


    expect(Object.keys(fields).sort()).toEqual(
      ['candidatos', 'contactId', 'contatoAvaliado', 'conversationId', 'escolhido', 'tenantId'].sort(),
    );
    expect(JSON.stringify(fields)).not.toContain('5511');
  });

  it('number with no public declared: no trace, no new lines in the log', async () => {
    const withoutTrace: EscolhaDoNumero = { config: fakeConfig('unico'), motivo: 'primeiro_da_fila' };
    const { deps, info } = depsWith(withoutTrace);
    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(out.config?.agentId).toBe('unico');
    expect(out.rastroDoPublico).toBeUndefined();
    expect(rowTrace(info), 'quem não usa o público não ganha log novo por turno').toBeUndefined();
  });
});


function publicWith(over: Partial<PublicoDoAgente> = {}): PublicoDoAgente {
  return {
    incluirEtiquetas: [],
    excluirEtiquetas: [],
    incluirFunis: [],
    excluirFunis: [],
    incluirOrigens: [],
    excluirOrigens: [],
    ...over,
  };
}

function member(agentId: string, intentName: string, pub: PublicoDoAgente | null = null): RouterMember {
  return { agentId, intentName, intentDescription: intentName, examples: [], publico: pub } as RouterMember;
}

function routerWith(members: RouterMember[], over: Partial<LoadedRouter> = {}): LoadedRouter {
  return {
    id: 'router-1',
    name: 'R',
    classifierModel: null,
    classifierProvider: null,
    sticky: false,
    minConfidence: 0.6,
    fallbackAgentId: null,
    members,
    ...over,
  };
}


function configWith(agentId: string, pub: PublicoDoAgente | null = null): PublishedAgentConfig {
  return { ...fakeConfig(agentId), publico: pub } as PublishedAgentConfig;
}

const WITHOUT_LEAD_OPEN: FatosDoContato = { etiquetas: [], funisAbertos: [], origem: 'whatsapp' };

function scenario(op: {
  router: LoadedRouter;
  verdict?: IntentVerdict | null;
  fatos?: FatosDoContato | Error;
  configs?: Record<string, PublishedAgentConfig | null>;

  sessao?: PublishedAgentConfig | null;
}) {
  const classifyIntent = vi.fn().mockResolvedValue(op.verdict ?? null);
  const loadFactsDoPublic = vi.fn(async () => {
    if (op.fatos instanceof Error) throw op.fatos;
    return op.fatos ?? WITHOUT_LEAD_OPEN;
  });
  const loadPublishedAgentConfigById = vi.fn(
    async (db: unknown, org: string, id: string) => op.configs?.[id] ?? null,
  );
  const loadPublishedAgentConfig = vi.fn().mockResolvedValue(op.sessao ?? null);
  const info = vi.fn();
  const jev = {
    estado: Promise.resolve('desligada' as const),
    escolha: Promise.resolve(null),
    modo: Promise.resolve('comparacao' as const),
    observar: vi.fn(),
  };
  const queryJev = vi.fn(
    (db: unknown, entry: { membros: RouterMember[] }, depsLocal?: unknown) => jev,
  );
  const deps = {
    log: { info, warn: vi.fn(), error: vi.fn() },
    loadActiveRouter: vi.fn().mockResolvedValue(op.router),
    classifyIntent,
    carregarFatosDoPublico: loadFactsDoPublic,
    carregarFatosDoCrmDoContato: vi.fn().mockResolvedValue({
      fatos: { funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 },
      motivo: null,
    }),
    loadPublishedAgentConfigById,
    loadPublishedAgentConfig,
    consultarJev: queryJev,
    agenteDaCampanha: vi.fn().mockResolvedValue(null),
    registrarDecisao: vi.fn().mockResolvedValue(undefined),
    temIaDeSempre: vi.fn().mockResolvedValue(true),
  } as never;
  return { deps, classifyIntent, carregarFatosDoPublico: loadFactsDoPublic, info, consultarJev: queryJev, loadPublishedAgentConfigById };
}


function membersOfferedToClassifier(classifyIntent: ReturnType<typeof vi.fn>): string[] {
  const entryLocal = classifyIntent.mock.calls[0]![2] as { router: LoadedRouter };
  return entryLocal.router.members.map((m) => m.agentId);
}

const WITH_CUSTOMER_ACTIVE: FatosDoContato = { etiquetas: ['cliente ativo'], funisAbertos: [], origem: 'whatsapp' };

describe('agent public in ROUTER (#3722, slice 2)', () => {
  it('1. member barred by the public is NOT offered to the classifier (question assembled without it)', async () => {
    const router = routerWith([
      member('vendas', 'vendas', publicWith({ excluirEtiquetas: ['cliente ativo'] })),
      member('suporte', 'suporte'),
    ]);
    const { deps, classifyIntent, consultarJev: queryJev } = scenario({
      router,
      fatos: WITH_CUSTOMER_ACTIVE,
      verdict: { intentName: 'suporte', confidence: 0.9 },
      configs: { suporte: configWith('suporte') },
    });

    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(membersOfferedToClassifier(classifyIntent)).toEqual(['suporte']);


    const entryJev = queryJev.mock.calls[0]![1] as { membros: RouterMember[] };
    expect(entryJev.membros.map((m) => m.agentId)).toEqual(['suporte']);
    expect(out.config?.agentId).toBe('suporte');
    expect(out.outcome).toBe('classified');
  });

  it('2. all members barred: no model is called, no agent takes over, trace says `publico_barrou`', async () => {
    const lock = publicWith({ excluirEtiquetas: ['cliente ativo'] });
    const router = routerWith(
      [member('vendas', 'vendas', lock), member('suporte', 'suporte', lock)],
      { fallbackAgentId: 'fallback' },
    );
    const { deps, classifyIntent, consultarJev: queryJev, info, loadPublishedAgentConfigById } = scenario({
      router,
      fatos: WITH_CUSTOMER_ACTIVE,
      verdict: { intentName: 'vendas', confidence: 0.9 },

      configs: { fallback: configWith('fallback', lock) },
    });

    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(classifyIntent, 'sem membro elegível não há o que perguntar').not.toHaveBeenCalled();
    expect(queryJev, 'nem o Jev é perguntado').not.toHaveBeenCalled();
    expect(loadPublishedAgentConfigById, 'o fallback foi avaliado e barrado').toHaveBeenCalledWith(
      expect.anything(), 'org-1', 'fallback',
    );
    expect(out.config).toBeNull();
    expect(out.silencioPeloPublico).toBe(true);
    expect(out.rastroDoPublico).toMatchObject({
      origem: 'roteador',
      motivo: 'publico_barrou',
      contatoAvaliado: true,

      barrados: 3,
      escolhidoAgentId: null,
    });
    expect(out.rastroDoPublico?.candidatos.map((c) => [c.agentId, c.decisao?.regra])).toEqual([
      ['vendas', 'barrado_por_etiqueta_excluida'],
      ['suporte', 'barrado_por_etiqueta_excluida'],
      ['fallback', 'barrado_por_etiqueta_excluida'],
    ]);
    const row = info.mock.calls.find((c) => String(c[0]).includes('membros do roteador considerados'));
    expect(row?.[1]).toMatchObject({ origem: 'roteador', barrados: 3, motivo: 'publico_barrou' });
  });

  it('3. fallback blocked by the public does not assume: the conversation is left without an owner and the silence is registered', async () => {
    const router = routerWith(
      [member('vendas', 'vendas', publicWith({ incluirEtiquetas: ['cliente ativo'] }))],
      { fallbackAgentId: 'fallback' },
    );
    const { deps, classifyIntent } = scenario({
      router,
      fatos: WITH_CUSTOMER_ACTIVE,

      verdict: { intentName: null, confidence: 0.2 },
      configs: { fallback: configWith('fallback', publicWith({ excluirEtiquetas: ['cliente ativo'] })) },
    });

    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(classifyIntent, 'havia membro elegível: o classificador rodou').toHaveBeenCalledTimes(1);
    expect(out.config, 'o fallback barrado não vira dono da conversa').toBeNull();
    expect(out.outcome).toBe('no_match');
    expect(out.silencioPeloPublico).toBe(true);
    expect(out.rastroDoPublico?.candidatos.at(-1)).toMatchObject({
      agentId: 'fallback',
      decisao: { passa: false, regra: 'barrado_por_etiqueta_excluida' },
    });
    expect(out.rastroDoPublico?.barrados).toBe(1);
  });

  it('4. stuck agent who is no longer eligible loses his turn, and the turn falls to whoever the public accepts', async () => {
    const router = routerWith(
      [
        member('vendas', 'vendas', publicWith({ excluirEtiquetas: ['cliente ativo'] })),
        member('suporte', 'suporte', publicWith({ incluirEtiquetas: ['cliente ativo'] })),
      ],
      { sticky: true },
    );
    const { deps, classifyIntent } = scenario({
      router,
      fatos: WITH_CUSTOMER_ACTIVE,
      verdict: { intentName: 'suporte', confidence: 0.9 },
      configs: { suporte: configWith('suporte', publicWith({ incluirEtiquetas: ['cliente ativo'] })) },
    });

    const out = await resolveTurnAgent(
      {} as never,
      {} as never,
      { ...input, stickyAgentId: 'vendas', stickyIntent: 'vendas' },
      deps,
    );



    expect(membersOfferedToClassifier(classifyIntent)).toEqual(['suporte']);
    expect(out.config?.agentId).toBe('suporte');


    expect(out.outcome).toBe('classified');
  });

  it('4b. stuck agent blocked and classifier failing: DOES NOT get stuck — eligible fallback takes over', async () => {
    const router = routerWith(
      [
        member('vendas', 'vendas', publicWith({ excluirEtiquetas: ['cliente ativo'] })),
        member('suporte', 'suporte'),
      ],
      { sticky: true, fallbackAgentId: 'suporte-fb' },
    );
    const { deps } = scenario({
      router,
      fatos: WITH_CUSTOMER_ACTIVE,


      verdict: null,
      configs: { 'suporte-fb': configWith('suporte-fb') },
    });

    const out = await resolveTurnAgent(
      {} as never,
      {} as never,
      { ...input, stickyAgentId: 'vendas', stickyIntent: 'vendas' },
      deps,
    );

    expect(out.config?.agentId).toBe('suporte-fb');
    expect(out.outcome).toBe('classifier_failed');
  });

  it('5a. contact without open lead and member with `include_pipeline_ids` DOES NOT pass (only these funnels require an open card)', async () => {
    const router = routerWith([
      member('funil-vendas', 'vendas', publicWith({ incluirFunis: ['funil-vendas'] })),
      member('sem-funil', 'suporte'),
    ]);
    const { deps, classifyIntent } = scenario({
      router,
      fatos: WITHOUT_LEAD_OPEN,
      verdict: { intentName: 'suporte', confidence: 0.9 },
      configs: { 'sem-funil': configWith('sem-funil') },
    });

    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(membersOfferedToClassifier(classifyIntent)).toEqual(['sem-funil']);
    expect(out.config?.agentId).toBe('sem-funil');
  });

  it('5b. contact without open lead and member with `exclude_pipeline_ids` PASSES (exclusion does not silence those who arrive)', async () => {
    const router = routerWith([
      member('nao-suporte', 'vendas', publicWith({ excluirFunis: ['funil-suporte'] })),
    ]);
    const { deps, classifyIntent } = scenario({
      router,
      fatos: WITHOUT_LEAD_OPEN,
      verdict: { intentName: 'vendas', confidence: 0.9 },
      configs: { 'nao-suporte': configWith('nao-suporte') },
    });

    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(membersOfferedToClassifier(classifyIntent)).toEqual(['nao-suporte']);
    expect(out.config?.agentId).toBe('nao-suporte');
  });

  it('6. org without any audience configured: today\'s behavior and ZERO reading of contact facts', async () => {
    const router = routerWith([member('vendas', 'vendas'), member('suporte', 'suporte')]);
    const { deps, classifyIntent, carregarFatosDoPublico: loadFactsDoPublic } = scenario({
      router,
      verdict: { intentName: 'vendas', confidence: 0.9 },
      configs: { vendas: configWith('vendas') },
    });

    const out = await resolveTurnAgent({} as never, {} as never, input, deps);

    expect(loadFactsDoPublic, 'quem não configurou público não paga consulta').not.toHaveBeenCalled();
    expect(membersOfferedToClassifier(classifyIntent)).toEqual(['vendas', 'suporte']);
    expect(out.config?.agentId).toBe('vendas');
    expect(out.outcome).toBe('classified');
    expect(out.rastroDoPublico, 'sem público não há rastro').toBeUndefined();
  });

  it('error when READING the facts of the contact does not decide in the dark: the resolution rejects (the queue re-tries)', async () => {
    const router = routerWith([
      member('vendas', 'vendas', publicWith({ excluirEtiquetas: ['cliente ativo'] })),
    ]);
    const { deps, classifyIntent } = scenario({
      router,
      fatos: new Error('banco fora'),
      verdict: { intentName: 'vendas', confidence: 0.9 },
      configs: { vendas: configWith('vendas') },
    });

    await expect(resolveTurnAgent({} as never, {} as never, input, deps)).rejects.toMatchObject({
      name: 'ErroDeLeituraDoPublico',
    });
    expect(classifyIntent, 'sem fatos não se escolhe agente no escuro').not.toHaveBeenCalled();
  });
});
