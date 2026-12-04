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

  channel: () => ({ send: vi.fn(async () => ({ kind: 'sent' })) }),
} as unknown as InboundTurnDeps;

const assisted = {
  agentId: 'A',
  versionId: 'version-A',
  operationRevision: '7',
  operationMode: 'assisted',
  pausedAt: null,
  handoffKeywords: ['suporte'],
} as PublishedAgentConfig;

function pool() {
  mocks.router.mockResolvedValue(null);
  mocks.byId.mockResolvedValue(assisted);
  mocks.bySession.mockResolvedValue(assisted);
  mocks.conversationAgent.mockResolvedValue(assisted);
  return {
    query: vi.fn(async (sql: string) => {
      if (typeof sql === 'string' && sql.includes('lead_checkpoints')) return { rows: [] };
      return { rows: [{ active_ai_agent_id: null, active_intent: null, body: 'oi' }] };
    }),
  };
}


function context(
  messages: Array<{ direction: 'inbound' | 'outbound'; body: string }>,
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
      messages: messages,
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
  mocks.leadContext.mockResolvedValue(context([{ direction: 'inbound', body: 'oi, tudo bem?' }]));
});

describe('assisted mode: deterministic detections run before draft (#1648)', () => {


  it('STOP on inbound → warning + opt-out pass, and NO draft', async () => {
    mocks.leadContext.mockResolvedValue(context([{ direction: 'inbound', body: 'SAIR' }]));
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });



    expect(mocks.aviso).toHaveBeenCalledTimes(1);
    expect(mocks.aviso.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ motivo: 'suspeita_de_opt_out' }),
    );


    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.passagem).toHaveBeenCalledWith(
      p,
      { tenantId: ids.org, leadId: ids.contact, conversationId: ids.conversation },
      expect.objectContaining({ reason: 'suspected_optout' }),
    );
    expect(mocks.draft, 'quem pediu para parar não ganha rascunho').not.toHaveBeenCalled();
  });


  it('explicit request from human → handoff passage at Central, not draft', async () => {
    mocks.leadContext.mockResolvedValue(
      context([{ direction: 'inbound', body: 'quero falar com uma pessoa' }]),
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

  it('handoff keyword configured → pass, not just draft', async () => {
    mocks.leadContext.mockResolvedValue(
      context([{ direction: 'inbound', body: 'abre um chamado no suporte pra mim' }]),
    );
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('STOP with the CRM out → notice reading the bank contact, and the transfer takes place', async () => {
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



  it('common message → the draft EXITS and nothing is escalated (control)', async () => {
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.draft).toHaveBeenCalledTimes(1);
    expect(mocks.draft).toHaveBeenCalledWith(
      p,
      deps,
      expect.objectContaining({ agent: assisted, organizationId: ids.org }),
    );
    expect(mocks.passagem).not.toHaveBeenCalled();
    expect(mocks.aviso).not.toHaveBeenCalled();
  });



  it('contact already blocked in CRM → scheduled follow-ups canceled now', async () => {
    mocks.leadContext.mockResolvedValue(
      context([{ direction: 'inbound', body: 'oi, tudo bem?' }], true),
    );
    const p = pool();
    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    expect(mocks.cancel).toHaveBeenCalledWith(p, ids.org, ids.contact);
  });



  it('assisted agent follow-up becomes a draft instead of disappearing', async () => {
    const p = pool();
    await runAgentTurn(
      deps,
      followup as never,
      p as never,
      { workerId: 'w' },
      {
        resolvedAgent: {
          config: assisted,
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
      expect.objectContaining({ agent: assisted, conversationId: ids.conversation }),
    );
  });
});

describe('wiring — detection comes BEFORE bypass to draft', () => {
  const SOURCE = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');

  function excerpt(signature: string): string {
    const i = SOURCE.indexOf(signature);
    expect(i, `assinatura ausente do fonte: ${signature}`).toBeGreaterThan(-1);
    return SOURCE.slice(i);
  }

  it('createInboundTurnHandler (inbound) detect before draft', () => {
    const t = excerpt('export function createInboundTurnHandler(');
    const det = t.indexOf('deteccoesDeterministicasDoAssistido(');
    const draft = t.indexOf('generateReplyDraft(');
    expect(det, 'o ramo assistido do handler não roda as detecções').toBeGreaterThan(-1);
    expect(draft, 'o rascunho sumiu do ramo assistido').toBeGreaterThan(det);
  });

  it('executeTurnoDoAgente detects it before drafting, and the follow-up enters the branch', () => {
    const t = excerpt('async function executarTurnoDoAgente(');
    const det = t.indexOf('deteccoesDeterministicasDoAssistido(');
    const draft = t.indexOf('generateReplyDraft(');
    expect(det, 'o ramo assistido do turno não roda as detecções').toBeGreaterThan(-1);
    expect(draft).toBeGreaterThan(det);
    expect(t).toMatch(/job\.kind === 'followup_turn'/);
  });
});

describe('the suspected opt-out warning only describes the action that exists (#1713)', () => {

  function optionsOfHandoff(): {
    inboxTitle?: string;
    reason?: string;
    passagem?: { origem?: string; motivoCodigo?: string };
  } {
    expect(mocks.passagem, 'sem passagem não há aviso na Central para medir').toHaveBeenCalledTimes(1);
    return mocks.passagem.mock.calls[0]?.[2] as never;
  }


  it('ASSISTED path: the Central item comes out with the title of the existing action', async () => {
    mocks.leadContext.mockResolvedValue(context([{ direction: 'inbound', body: 'SAIR' }]));
    const p = pool();

    await createInboundTurnHandler(deps)(inbound as never, p as never, { workerId: 'w' });

    const opts = optionsOfHandoff();
    expect(opts.reason, 'este caso só mede o handoff de suspeita de opt-out').toBe(
      'suspected_optout',
    );
    expect(opts.inboxTitle).toBe(TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT);

    expect(opts.passagem).toEqual(
      expect.objectContaining({ origem: 'opt_out_provavel', motivoCodigo: 'suspected_optout' }),
    );
  });

  it('AUTOMATIC path: the same title, with the same handoff remainder', async () => {
    const automatic = {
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
    mocks.byId.mockResolvedValue(automatic);
    mocks.bySession.mockResolvedValue(automatic);
    mocks.conversationAgent.mockResolvedValue(automatic);
    mocks.classify.mockResolvedValue({ intentName: null, confidence: null, outcome: 'fallback' });
    mocks.leadContext.mockResolvedValue(context([{ direction: 'inbound', body: 'SAIR' }]));
    const p = pool();

    await runAgentTurn(deps, inbound as never, p as never, { workerId: 'w' }, {
      resolvedAgent: {
        config: automatic,
        routerId: null,
        intentName: null,
        confidence: null,
        outcome: 'fallback',
      },
      channelSessionId: ids.channel,
      conversationId: ids.conversation,
      buildOpening: () => '',
    } as never);

    const opts = optionsOfHandoff();
    expect(opts.reason).toBe('suspected_optout');
    expect(opts.inboxTitle, 'os dois caminhos dizem a MESMA coisa').toBe(
      TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT,
    );
    expect(opts.passagem).toEqual(
      expect.objectContaining({ origem: 'opt_out_provavel', motivoCodigo: 'suspected_optout' }),
    );
  });

  describe('the promise that the product does not fulfill is nowhere to be found', () => {
    const ROOT = process.cwd();
    const RAIZES = ['app', 'components', 'hooks', 'lib', 'workers'] as const;
    const PROHIBITED = /confirmar\s+bloqueio\s+do\s+contato/iu;

    function files(dir: string): string[] {
      const alvos: string[] = [];
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = posix.join(dir, entry.name);
        if (entry.isDirectory()) alvos.push(...files(rel));
        else if (rel.endsWith('.ts') || rel.endsWith('.tsx')) alvos.push(rel);
      }
      return alvos;
    }

    const alvos = RAIZES.flatMap((r) => files(r));

    it('no production file tells the team to block contact by hand', () => {
      expect(alvos.length, 'guarda de vacuidade: a varredura não achou arquivo').toBeGreaterThan(500);
      const culpados = alvos.filter((f) => PROHIBITED.test(readFileSync(join(ROOT, f), 'utf8')));
      expect(culpados, 'aviso mandando a equipe bloquear um contato à mão (DEC-013, fora)').toEqual([]);
    });

    it('negative control: the scan sees the phrase when it exists', () => {
      const restaurado = `inboxTitle: 'Suspeita de opt-out — ${['confirmar', 'bloqueio', 'do', 'contato'].join(' ')} no CRM',`;
      expect(PROHIBITED.test(restaurado)).toBe(true);

      expect(PROHIBITED.test(`inboxTitle: '${TITULO_DO_HANDOFF_POR_SUSPEITA_DE_OPT_OUT}',`)).toBe(false);
    });
  });
});
