import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishedAgentConfig } from '@/lib/agent-engine/agent/agent-config';

const mocks = vi.hoisted(() => ({
  router: vi.fn(),
  classify: vi.fn(),
  agente: vi.fn(),
  draft: vi.fn(),
  passagem: vi.fn(),
  aviso: vi.fn(),
  avisoLendo: vi.fn(),
  emHandoff: vi.fn(),
  leadContext: vi.fn(),
}));

vi.mock('@/lib/agent-engine/agent/router-config', () => ({ loadActiveRouter: mocks.router }));
vi.mock('@/lib/agent-engine/agent/intent-classifier', () => ({ classifyIntent: mocks.classify }));
vi.mock('@/lib/agent-engine/agent/agent-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadPublishedAgentConfigById: mocks.agente,
  loadPublishedAgentConfig: mocks.agente,
  loadConversationAgentConfig: mocks.agente,
}));
vi.mock('@/lib/agent-engine/agent/reply-drafts', () => ({ generateReplyDraft: mocks.draft }));
vi.mock('@/lib/customer-service/fronteira-server', () => ({
  currentExecutionBoundary: () => undefined,
  setExecutionAgentOperation: vi.fn(),
  guardServiceEffect: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isLeadInHandoff: mocks.emHandoff,
  performHumanHandoff: mocks.passagem,
}));
vi.mock('@/lib/agent-engine/agent/escalation-notice', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  notifyLeadOfEscalation: mocks.aviso,
  notifyLeadAfterLoadingContact: mocks.avisoLendo,
}));
vi.mock('@/lib/agent-engine/cron/scheduler', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cancelPendingCronsForLead: vi.fn(async () => 0),
}));
vi.mock('@/lib/agent-engine/edge/crm/get-lead-context', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLeadContext: mocks.leadContext,
}));

vi.mock('@/lib/agent-engine/agent/playbook', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadPlaybook: vi.fn(async () => ({ prompt: '## Identidade\nTeste.', versionIds: {} })),
}));
vi.mock('@/lib/agent-engine/agent/org-time-zone', () => ({ organizationTimeZone: vi.fn(async () => 'UTC') }));
vi.mock('@/lib/ai/eligibility/query-pg', () => ({ decideConversationEligibility: vi.fn(async () => null) }));

import { createInboundTurnHandler, type InboundTurnDeps } from '@/lib/agent-engine/agent/inbound-turn';

const ids = {
  org: '13000000-0000-4000-8000-000000000001', contact: '13000000-0000-4000-8000-000000000002',
  conversation: '13000000-0000-4000-8000-000000000003', channel: '13000000-0000-4000-8000-000000000004',
  job: '13000000-0000-4000-8000-000000000005',
};
const job = {
  id: ids.job, organization_id: ids.org, contact_id: ids.contact, kind: 'inbound_turn',
  payload: { conversation_id: ids.conversation, contact_id: ids.contact, channel_session_id: ids.channel,
    inbound_message_id: '13000000-0000-4000-8000-000000000006', crm_event_id: '13000000-0000-4000-8000-000000000007' },
};
const deps = {
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  llmCfg: {}, crmCfg: {}, knobs: {},


  clock: () => new Date('2026-10-21T15:00:00Z'),
  channel: () => ({ send: vi.fn(async () => ({ kind: 'sent' })) }),
} as unknown as InboundTurnDeps;
const assisted = {
  agentId: 'A', versionId: 'version-A', operationRevision: '7', operationMode: 'assisted',
  pausedAt: null, handoffKeywords: [],
} as unknown as PublishedAgentConfig;


function run(message: string) {
  mocks.leadContext.mockResolvedValue({
    ok: true, tokenCount: 12, lgpd: { isAnonymized: false },
    context: {
      lead_id: ids.contact, conversation_id: ids.conversation, last_human_decision: null,
      contact: { name: 'Client', phone: null, email: null, tags: [], is_blocked: false },
      messages: [{ direction: 'inbound', body: message }],
    },
  });
  const pool = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('org_guardrail_layers')) return { rows: [{ enabled: true }] };
      if (sql.includes('from messages m')) return { rows: [{ body: message }] };
      if (sql.includes('lead_checkpoints')) return { rows: [] };
      return { rows: [{ active_ai_agent_id: null, active_intent: null, body: message }] };
    }),
  };
  return createInboundTurnHandler(deps)(job as never, pool as never, { workerId: 'w' });
}

const handoffSales = () =>
  mocks.passagem.mock.calls.filter((c) => (c[2] as { reason?: string })?.reason === 'restricao_comercial');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.router.mockResolvedValue(null);
  mocks.agente.mockResolvedValue(assisted);
  mocks.emHandoff.mockResolvedValue(false);
  mocks.aviso.mockResolvedValue({ avisado: true });
  mocks.avisoLendo.mockResolvedValue({ avisado: true });
  mocks.passagem.mockResolvedValue(undefined);
});

describe('commercial restriction gives way to opt-out and human request', () => {
  it('mixed message with opt-out: the opt-out is registered and the customer does NOT receive the commercial notice', async () => {
    await run('Quanto custa? Para de me mandar mensagem');
    expect(mocks.avisoLendo, 'o aviso comercial sai por notifyLeadAfterLoadingContact').not.toHaveBeenCalled();
    expect(handoffSales()).toEqual([]);
    expect(mocks.aviso).toHaveBeenCalledOnce();
    expect(mocks.aviso.mock.calls[0]?.[2]).toMatchObject({ motivo: 'suspeita_de_opt_out' });
    expect(mocks.passagem).toHaveBeenCalledOnce();
    expect(mocks.passagem.mock.calls[0]?.[2]).toMatchObject({ reason: 'suspected_optout' });
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('mixed message with human request: goes as a human request, not as a business matter', async () => {
    await run('Qual o preço? Quero falar com um atendente');
    expect(mocks.avisoLendo).not.toHaveBeenCalled();
    expect(handoffSales()).toEqual([]);
    expect(mocks.passagem.mock.calls[0]?.[2]).toMatchObject({ reason: 'requested_human' });
  });



  it('AUTOMATIC mode: the mixed message arrives at the suspected opt-out branch within the shift', async () => {
    mocks.agente.mockResolvedValue({ ...assisted, operationMode: 'automatic', toolIds: [], knowledgeSourceIds: [],
      systemPrompt: '', provider: 'anthropic', model: 'claude-teste', credentialId: null, maxSteps: 4,
      historyMessageWindow: 10, historyTokenWindow: 1000, handoffToolEnabled: false, splitMessages: false,
      casesEnabled: false, multimodalInput: false });
    await run('Quanto custa? Para de me mandar mensagem');
    expect(mocks.avisoLendo).not.toHaveBeenCalled();
    expect(handoffSales()).toEqual([]);
    expect(mocks.aviso.mock.calls[0]?.[2]).toMatchObject({ motivo: 'suspeita_de_opt_out' });
    expect(mocks.passagem).toHaveBeenCalledOnce();
    expect(mocks.passagem.mock.calls[0]?.[2]).toMatchObject({ reason: 'suspected_optout' });
    expect(vi.mocked(deps.log.info).mock.calls.map((c) => c[0]))
      .toContain('possível opt-out detectado no inbound — bot silenciado e escalado ao humano');
  });

  it('CONTROL: price only, with the layer on → commercial ticket (the restriction is set here)', async () => {
    await run('Quanto custa o óculos?');
    expect(mocks.avisoLendo).toHaveBeenCalledOnce();
    expect(mocks.avisoLendo.mock.calls[0]?.[2]).toMatchObject({ motivo: 'outro' });
    expect(handoffSales()).toHaveLength(1);
    expect(handoffSales()[0]?.[2]).toMatchObject({ inboxTitle: 'Amounts and negotiation — human support needed' });
    expect(mocks.router, 'a passagem comercial vem antes do roteador').not.toHaveBeenCalled();
  });
});
