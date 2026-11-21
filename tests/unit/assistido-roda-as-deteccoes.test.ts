import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishedAgentConfig } from '@/lib/agent-engine/agent/agent-config';

const mocks = vi.hoisted(() => ({
  router: vi.fn(),
  classify: vi.fn(),
  byId: vi.fn(),
  bySession: vi.fn(),
  conversationAgent: vi.fn(),
  draft: vi.fn(),
  passagem: vi.fn(),
  aviso: vi.fn(),
  avisoLendo: vi.fn(),
  cancel: vi.fn(),
  emHandoff: vi.fn(),
  elegibilidade: vi.fn(),
  leadContext: vi.fn(),
}));

vi.mock('@/lib/agent-engine/agent/router-config', () => ({ loadActiveRouter: mocks.router }));
vi.mock('@/lib/agent-engine/agent/intent-classifier', () => ({ classifyIntent: mocks.classify }));
vi.mock('@/lib/agent-engine/agent/agent-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadPublishedAgentConfigById: mocks.byId,
  loadPublishedAgentConfig: mocks.bySession,
  loadConversationAgentConfig: mocks.conversationAgent,
  // #3722: a escolha do agente do número passa por aqui; o dublê deriva do
  // `bySession` acima, sem público.
  escolherAgenteDoNumero: async (...a: unknown[]) => ({ config: await (mocks.bySession as (...x: unknown[]) => unknown)(...a), motivo: 'primeiro_da_fila' }),
}));
vi.mock('@/lib/agent-engine/agent/reply-drafts', () => ({ generateReplyDraft: mocks.draft }));
vi.mock('@/lib/atendimento/fronteira-server', () => ({
  currentExecutionBoundary: () => undefined,
  setExecutionAgentOperation: vi.fn(),
  guardServiceEffect: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isLeadInHandoff: mocks.emHandoff,
  performHumanHandoff: mocks.passagem,
}));
vi.mock('@/lib/agent-engine/agent/aviso-de-escalacao', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  avisarLeadDaEscalacao: mocks.aviso,
  avisarLeadLendoOContato: mocks.avisoLendo,
}));
vi.mock('@/lib/agent-engine/cron/scheduler', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cancelPendingCronsForLead: mocks.cancel,
}));
vi.mock('@/lib/agent-engine/edge/crm/get-lead-context', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLeadContext: mocks.leadContext,
}));
// A restrição comercial (#2877) fica fora do que este arquivo mede: desligada.
vi.mock('@/lib/escalacao/assunto-comercial', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(), comercialExigeHumano: vi.fn(async () => false),
}));
vi.mock('@/lib/agent-engine/guardrails/camadas-da-org', () => ({
  lerCamadasDaOrg: vi.fn(async () => ({})),
  camadaLigada: vi.fn(() => false),
}));
vi.mock('@/lib/agent-engine/agent/fuso-da-org', () => ({
  fusoDaOrganizacao: vi.fn(async () => 'UTC'),
}));
vi.mock('@/lib/ai/elegibilidade/consulta-pg', () => ({
  decidirElegibilidadeDaConversa: mocks.elegibilidade,
}));
vi.mock('@/lib/agent-engine/pacing/store', () => ({
  loadChannelKnobs: vi.fn(async () => ({ knobs: {} })),
}));
vi.mock('@/lib/agent-engine/pacing/engine', () => ({
  janelaDeEnvioAberta: () => true,
  proximaAberturaDaJanela: vi.fn(),
}));
vi.mock('@/lib/agent-engine/pacing/aviso-de-janela', () => ({
  resolverAvisoDeJanela: vi.fn(async () => 0),
  avisarJanelaFechada: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/playbook', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadPlaybook: vi.fn(async () => ({ prompt: 'playbook' })),
  loadOrgMemory: vi.fn(async () => null),
  loadSkills: vi.fn(async () => []),
}));

import {
  createInboundTurnHandler,
  runAgentTurn,
  TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT,
  type InboundTurnDeps,
} from '@/lib/agent-engine/agent/inbound-turn';

const ids = {
  org: '11000000-0000-4000-8000-000000000001',
  contact: '11000000-0000-4000-8000-000000000002',
  conversation: '11000000-0000-4000-8000-000000000003',
  channel: '11000000-0000-4000-8000-000000000004',
  job: '11000000-0000-4000-8000-000000000005',
  mensagem: '11000000-0000-4000-8000-000000000006',
  evento: '11000000-0000-4000-8000-000000000007',
  followup: '11000000-0000-4000-8000-000000000008',
};

const inbound = {
  id: ids.job,
  organization_id: ids.org,
  contact_id: ids.contact,
  kind: 'inbound_turn',
  payload: {
    conversation_id: ids.conversation,
    contact_id: ids.contact,
    channel_session_id: ids.channel,
    inbound_message_id: ids.mensagem,
    crm_event_id: ids.evento,
  },
};

const followup = {
  id: ids.followup,
  organization_id: ids.org,
  contact_id: ids.contact,
  kind: 'followup_turn',
  payload: { conversation_id: ids.conversation, contact_id: ids.contact },
};

const deps = {
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  llmCfg: {},
  crmCfg: {},
  knobs: {},
  // Seam de canal injetado: o aviso da passagem nunca constrói um adapter real.
  channel: () => ({ send: vi.fn(async () => ({ kind: 'sent' })) }),
} as unknown as InboundTurnDeps;

const assistido = {
  agentId: 'A',
  versionId: 'version-A',
  operationRevision: '7',
  operationMode: 'assisted',
  pausedAt: null,
  handoffKeywords: ['suporte'],
} as PublishedAgentConfig;

function pool() {
  mocks.router.mockResolvedValue(null);
  mocks.byId.mockResolvedValue(assistido);
  mocks.bySession.mockResolvedValue(assistido);
  mocks.conversationAgent.mockResolvedValue(assistido);
  return {
    query: vi.fn(async (sql: string) => {
      if (typeof sql === 'string' && sql.includes('lead_checkpoints')) return { rows: [] };
      return { rows: [{ active_ai_agent_id: null, active_intent: null, body: 'oi' }] };
    }),
  };
}

/** O contexto do lead como o turno o enxerga — fonte dos inbounds pendentes. */
function contexto(
  mensagens: Array<{ direction: 'inbound' | 'outbound'; body: string }>,
  isBlocked = false,
) {
  return {
    ok: true,
    tokenCount: 12,
    lgpd: { isAnonymized: false },
    context: {
      lead_id: ids.contact,
      contact: { name: 'Client', phone: null, email: null, tags: [], is_blocked: isBlocked },
      conversation_id: ids.conversation,
      last_human_decision: null,
      messages: mensagens,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.emHandoff.mockResolvedValue(false);
  mocks.elegibilidade.mockResolvedValue({ permite: true, motivo: 'gate_aberto' });
  mocks.aviso.mockResolvedValue({ avisado: true });
  mocks.avisoLendo.mockResolvedValue({ avisado: true });
  mocks.passagem.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(2);
  mocks.leadContext.mockResolvedValue(contexto([{ direction: 'inbound', body: 'oi, tudo bem?' }]));
});

describe('modo assistido: as detecções determinísticas rodam antes do rascunho (#1648)', () => {
  // (1) STOP/OPT-OUT — o caso de LGPD. O rascunho pendente de aprovação não
  // segura este ramo: o pedido de parar é registrado AGORA.
  it('STOP no inbound → aviso + passagem de opt-out, e NENHUM rascunho', async () => {
    mocks.leadContext.mockResolvedValue(contexto([{ direction: 'inbound', body: 'SAIR' }]));
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    // O aviso sai ANTES da passagem — ordem obrigação (force_human armaria o
    // gate que o vetaria). É a mesma ordem do caminho automático.
    expect(mocks.aviso).toHaveBeenCalledTimes(1);
    expect(mocks.aviso.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ motivo: 'suspeita_de_opt_out' }),
    );
    // `performHumanHandoff` é o que silencia para sempre E cancela os crons
    // agendados (F4-07) — o mesmo mecanismo durável do automático.
    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.passagem).toHaveBeenCalledWith(
      p,
      { tenantId: ids.org, leadId: ids.contact, conversationId: ids.conversation },
      expect.objectContaining({ reason: 'suspected_optout' }),
    );
    expect(mocks.draft, 'quem pediu para parar não ganha rascunho').not.toHaveBeenCalled();
  });

  // (2) PEDIDO DE HUMANO — a detecção regex built-in (F4-06).
  it('pedido explícito de humano → passagem de handoff na Central, não rascunho', async () => {
    mocks.leadContext.mockResolvedValue(
      contexto([{ direction: 'inbound', body: 'quero falar com uma pessoa' }]),
    );
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.passagem).toHaveBeenCalledWith(
      p,
      { tenantId: ids.org, leadId: ids.contact, conversationId: ids.conversation },
      expect.objectContaining({
        reason: 'requested_human',
        passagem: expect.objectContaining({ origem: 'pedido_explicito' }),
      }),
    );
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('palavra-chave de handoff configurada → passagem, não só rascunho', async () => {
    mocks.leadContext.mockResolvedValue(
      contexto([{ direction: 'inbound', body: 'abre um chamado no suporte pra mim' }]),
    );
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('STOP com o CRM fora → aviso lendo o contato do banco, e a passagem acontece', async () => {
    mocks.leadContext.mockResolvedValue({ ok: false, error: { code: 'crm_unavailable' } });
    const p = pool();
    p.query.mockImplementation(async (sql: string) => {
      if (sql.includes('lead_checkpoints')) return { rows: [] };
      if (sql.includes('from messages') && sql.includes('and id = $3')) {
        return { rows: [{ active_ai_agent_id: null, active_intent: null, body: 'SAIR' }] };
      }
      return { rows: [{ active_ai_agent_id: null, active_intent: null, body: 'oi' }] };
    });
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.avisoLendo).toHaveBeenCalledTimes(1);
    expect(mocks.avisoLendo.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ motivo: 'suspeita_de_opt_out' }),
    );
    expect(mocks.avisoLendo.mock.calls[0]?.[2]).not.toHaveProperty('lgpd');
    expect(mocks.aviso, 'sem contexto, o aviso sem lgpd não pode sair').not.toHaveBeenCalled();
    expect(mocks.passagem).toHaveBeenCalledWith(
      p,
      { tenantId: ids.org, leadId: ids.contact, conversationId: ids.conversation },
      expect.objectContaining({ reason: 'suspected_optout' }),
    );
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  // CONTROLE POSITIVO — sem ele os quatro vermelhos de cima ficariam verdes
  // por AUSÊNCIA se o modo assistido inteiro morresse.
  it('mensagem comum → o rascunho SAI e nada é escalado (controle)', async () => {
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.draft).toHaveBeenCalledTimes(1);
    expect(mocks.draft).toHaveBeenCalledWith(
      p,
      deps,
      expect.objectContaining({ agent: assistido, organizationId: ids.org }),
    );
    expect(mocks.passagem).not.toHaveBeenCalled();
    expect(mocks.aviso).not.toHaveBeenCalled();
  });

  // (1, corolário) O opt-out JÁ registrado na fonte: sem mensagem nova que
  // casasse, mas os crons agendados têm de morrer no mesmo turno.
  it('contato já bloqueado no CRM → follow-ups agendados cancelados agora', async () => {
    mocks.leadContext.mockResolvedValue(
      contexto([{ direction: 'inbound', body: 'oi, tudo bem?' }], true),
    );
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.cancel).toHaveBeenCalledWith(p, ids.org, ids.contact);
  });

  // (3) FOLLOW-UP — caía no `return` genérico e sumia: sem envio, sem rascunho
  // e sem aviso. Agora vira rascunho, como o inbound.
  it('follow-up de agente assistido vira rascunho em vez de sumir', async () => {
    const p = pool();
    await runAgentTurn(
      deps,
      followup as never,
      p as never,
      { workerId: 'w' },
      {
        resolvedAgent: {
          config: assistido,
          routerId: null,
          intentName: null,
          confidence: null,
          outcome: 'fallback',
        },
        channelSessionId: ids.channel,
        conversationId: ids.conversation,
        buildOpening: () => '',
      } as never,
    );

    expect(mocks.draft, 'o follow-up do assistido não pode sumir em silêncio').toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.draft).toHaveBeenCalledWith(
      p,
      deps,
      expect.objectContaining({ agent: assistido, conversationId: ids.conversation }),
    );
  });
});

describe('fiação — a detecção vem ANTES do desvio para o rascunho', () => {
  const FONTE = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');

  function trecho(assinatura: string): string {
    const i = FONTE.indexOf(assinatura);
    expect(i, `assinatura ausente do fonte: ${assinatura}`).toBeGreaterThan(-1);
    return FONTE.slice(i);
  }

  it('createInboundTurnHandler (inbound) detecta antes de rascunhar', () => {
    const t = trecho('export function createInboundTurnHandler(');
    const det = t.indexOf('deteccoesDeterministicasDoAssistido(');
    const rascunho = t.indexOf('generateReplyDraft(');
    expect(det, 'o ramo assistido do handler não roda as detecções').toBeGreaterThan(-1);
    expect(rascunho, 'o rascunho sumiu do ramo assistido').toBeGreaterThan(det);
  });

  it('executarTurnoDoAgente detecta antes de rascunhar, e o follow-up entra no ramo', () => {
    const t = trecho('async function executarTurnoDoAgente(');
    const det = t.indexOf('deteccoesDeterministicasDoAssistido(');
    const rascunho = t.indexOf('generateReplyDraft(');
    expect(det, 'o ramo assistido do turno não roda as detecções').toBeGreaterThan(-1);
    expect(rascunho).toBeGreaterThan(det);
    expect(t).toMatch(/job\.kind === 'followup_turn'/);
  });
});

describe('o aviso de suspeita de opt-out só descreve a ação que existe (#1713)', () => {
  /** O que o `performHumanHandoff` recebeu — o item da Central nasce daqui. */
  function opcoesDoHandoff(): {
    inboxTitle?: string;
    reason?: string;
    passagem?: { origem?: string; motivoCodigo?: string };
  } {
    expect(mocks.passagem, 'sem passagem não há aviso na Central para medir').toHaveBeenCalledTimes(1);
    return mocks.passagem.mock.calls[0]?.[2] as never;
  }

  // PONTO 1 — o ramo ASSISTIDO (`deteccoesDeterministicasDoAssistido`).
  it('caminho ASSISTIDO: o item da Central sai com o título da ação existente', async () => {
    mocks.leadContext.mockResolvedValue(contexto([{ direction: 'inbound', body: 'SAIR' }]));
    const p = pool();

    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    const opts = opcoesDoHandoff();
    expect(opts.reason, 'este caso só mede o handoff de suspeita de opt-out').toBe(
      'suspected_optout',
    );
    expect(opts.inboxTitle).toBe(TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT);
    // O RESTO DO HANDOFF fica INTACTO: o motivo e a passagem não mudaram.
    expect(opts.passagem).toEqual(
      expect.objectContaining({ origem: 'opt_out_provavel', motivoCodigo: 'suspected_optout' }),
    );
  });

  it('caminho AUTOMÁTICO: o mesmo título, com o mesmo resto de handoff', async () => {
    const automatico = {
      agentId: 'A',
      versionId: 'version-A',
      operationRevision: '7',
      operationMode: 'automatic',
      pausedAt: null,
      handoffKeywords: [],
      historyMessageWindow: 20,
      historyTokenWindow: 8000,
      toolIds: [],
    } as unknown as PublishedAgentConfig;
    mocks.router.mockResolvedValue(null);
    mocks.byId.mockResolvedValue(automatico);
    mocks.bySession.mockResolvedValue(automatico);
    mocks.conversationAgent.mockResolvedValue(automatico);
    mocks.classify.mockResolvedValue({ intentName: null, confidence: null, outcome: 'fallback' });
    mocks.leadContext.mockResolvedValue(contexto([{ direction: 'inbound', body: 'SAIR' }]));
    const p = pool();

    await runAgentTurn(deps, inbound as never, p as never, { workerId: 'w' }, {
      resolvedAgent: {
        config: automatico,
        routerId: null,
        intentName: null,
        confidence: null,
        outcome: 'fallback',
      },
      channelSessionId: ids.channel,
      conversationId: ids.conversation,
      buildOpening: () => '',
    } as never);

    const opts = opcoesDoHandoff();
    expect(opts.reason).toBe('suspected_optout');
    expect(opts.inboxTitle, 'os dois caminhos dizem a MESMA coisa').toBe(
      TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT,
    );
    expect(opts.passagem).toEqual(
      expect.objectContaining({ origem: 'opt_out_provavel', motivoCodigo: 'suspected_optout' }),
    );
  });

  describe('a promessa que o produto não cumpre não sobrou em lugar nenhum', () => {
    const RAIZ = process.cwd();
    const RAIZES = ['app', 'components', 'hooks', 'lib', 'workers'] as const;
    const PROIBIDO = /confirmar\s+bloqueio\s+do\s+contato/iu;

    function arquivos(dir: string): string[] {
      const alvos: string[] = [];
      for (const entrada of readdirSync(join(RAIZ, dir), { withFileTypes: true })) {
        const rel = posix.join(dir, entrada.name);
        if (entrada.isDirectory()) alvos.push(...arquivos(rel));
        else if (rel.endsWith('.ts') || rel.endsWith('.tsx')) alvos.push(rel);
      }
      return alvos;
    }

    const alvos = RAIZES.flatMap((r) => arquivos(r));

    it('nenhum arquivo de produção manda a equipe bloquear o contato à mão', () => {
      expect(alvos.length, 'guarda de vacuidade: a varredura não achou arquivo').toBeGreaterThan(500);
      const culpados = alvos.filter((f) => PROIBIDO.test(readFileSync(join(RAIZ, f), 'utf8')));
      expect(culpados, 'aviso mandando a equipe bloquear um contato à mão (DEC-013, fora)').toEqual([]);
    });

    it('controle negativo: a varredura enxerga a frase quando ela existe', () => {
      const restaurado = `inboxTitle: 'Suspeita de opt-out — ${['confirmar', 'bloqueio', 'do', 'contato'].join(' ')} no CRM',`;
      expect(PROIBIDO.test(restaurado)).toBe(true);
      // E o detector NÃO acusa o que está vivo hoje.
      expect(PROIBIDO.test(`inboxTitle: '${TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT}',`)).toBe(false);
    });
  });
});
