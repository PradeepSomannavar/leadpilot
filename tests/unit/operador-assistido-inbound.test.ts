import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishedAgentConfig } from '@/lib/agent-engine/agent/agent-config';

const mocks = vi.hoisted(() => ({
  router: vi.fn(), classify: vi.fn(), byId: vi.fn(), bySession: vi.fn(),
  draft: vi.fn(), operation: vi.fn(), handoff: vi.fn(), elegibilidade: vi.fn(), enqueue: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/router-config', () => ({ loadActiveRouter: mocks.router }));
vi.mock('@/lib/agent-engine/agent/intent-classifier', () => ({ classifyIntent: mocks.classify }));
vi.mock('@/lib/agent-engine/agent/agent-config', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  loadPublishedAgentConfigById: mocks.byId, loadPublishedAgentConfig: mocks.bySession,
  chooseAgentForNumber: async (...a: unknown[]) => ({ config: await (mocks.bySession as (...x: unknown[]) => unknown)(...a), motivo: 'primeiro_da_fila' }),
}));
vi.mock('@/lib/agent-engine/agent/reply-drafts', () => ({ generateReplyDraft: mocks.draft }));
vi.mock('@/lib/customer-service/fronteira-server', () => ({
  currentExecutionBoundary: () => undefined, setExecutionAgentOperation: mocks.operation,
  guardServiceEffect: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(), isLeadInHandoff: mocks.handoff,
}));
vi.mock('@/lib/agent-engine/queue/queue', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(), enqueueJob: mocks.enqueue,
}));
vi.mock('@/lib/escalation/assunto-comercial', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(), commercialRequiresHuman: vi.fn(async () => false),
}));
vi.mock('@/lib/agent-engine/guardrails/camadas-da-org', () => ({
  readOrganizationLayers: vi.fn(async () => ({})), isLayerEnabled: vi.fn(() => false),
}));
vi.mock('@/lib/agent-engine/agent/fuso-da-org', () => ({ organizationTimeZone: vi.fn(async () => 'UTC') }));
vi.mock('@/lib/ai/elegibilidade/consulta-pg', () => ({ decideConversationEligibility: mocks.elegibilidade }));
vi.mock('@/lib/agent-engine/pacing/store', () => ({ loadChannelKnobs: vi.fn(async () => ({ knobs: {} })) }));
vi.mock('@/lib/agent-engine/pacing/engine', () => ({ isSendWindowOpen: () => true, nextWindowOpening: vi.fn() }));
vi.mock('@/lib/agent-engine/pacing/aviso-de-janela', () => ({
  resolveWindowNotice: vi.fn(async () => 0), notifyWindowClosed: vi.fn(),
}));

import { createInboundTurnHandler, type InboundTurnDeps } from '@/lib/agent-engine/agent/inbound-turn';

const ids = {
  org: '11000000-0000-4000-8000-000000000001', contact: '11000000-0000-4000-8000-000000000002',
  conversation: '11000000-0000-4000-8000-000000000003', channel: '11000000-0000-4000-8000-000000000004',
  job: '11000000-0000-4000-8000-000000000005',
};
const job = {
  id: ids.job, organization_id: ids.org, contact_id: ids.contact, kind: 'inbound_turn',
  payload: { conversation_id: ids.conversation, contact_id: ids.contact, channel_session_id: ids.channel,
    inbound_message_id: '11000000-0000-4000-8000-000000000006', crm_event_id: '11000000-0000-4000-8000-000000000007' },
};
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const deps = { log, llmCfg: {}, crmCfg: {}, knobs: {} } as unknown as InboundTurnDeps;

const agent = (extra: Partial<PublishedAgentConfig> = {}): PublishedAgentConfig =>
  ({
    agentId: 'agente-1', versionId: 'version-1', operationRevision: '7', operationMode: 'assisted',
    pausedAt: null, handoffKeywords: [] as string[], operatorEnabled: true, ...extra,
  }) as PublishedAgentConfig;

function pool(a: PublishedAgentConfig | null) {
  mocks.router.mockResolvedValue(null);
  mocks.byId.mockResolvedValue(a);
  mocks.bySession.mockResolvedValue(a);
  return { query: vi.fn(async () => ({ rows: [{ active_ai_agent_id: null, active_intent: null, body: 'oi' }] })) };
}

const run = (p: unknown) => createInboundTurnHandler(deps)(job as never, p as never, { workerId: 'worker' });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handoff.mockResolvedValue(false);
  mocks.elegibilidade.mockResolvedValue({ permite: true, motivo: 'gate_aberto' });
  mocks.enqueue.mockResolvedValue({ job: { id: 'op-1' }, deduped: false });
});

describe('agent in assisted mode', () => {
  it('the draft EXITS as before AND the operator_turn is enqueued', async () => {
    const a = agent({ operationMode: 'assisted' });
    await run(pool(a));

    expect(mocks.draft).toHaveBeenCalledOnce();
    expect(mocks.enqueue).toHaveBeenCalledOnce();
    const [, org, entry] = mocks.enqueue.mock.calls[0]!;
    expect(org).toBe(ids.org);
    expect(entry).toMatchObject({
      kind: 'operator_turn',
      leadId: ids.contact,

      sourceEventId: ids.job,
      payload: { conversation_id: ids.conversation, origin_job_id: ids.job, agent_id: 'agente-1', trigger: 'assistido' },
    });

    expect(mocks.draft.mock.invocationCallOrder[0]!).toBeLessThan(mocks.enqueue.mock.invocationCallOrder[0]!);
  });

  it('Operator paper off → draft comes out, nothing is queued', async () => {
    await run(pool(agent({ operatorEnabled: false })));
    expect(mocks.draft).toHaveBeenCalledOnce();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('agent PAUSED → nothing is queued (operator_turn would stop it anyway)', async () => {
    await run(pool(agent({ pausedAt: '2026-11-01T00:00:00Z' as never })));
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('eligibility gate closed → neither draft nor operator_turn (turn has not started)', async () => {
    mocks.elegibilidade.mockResolvedValue({ permite: false, motivo: 'dono_humano' });
    await run(pool(agent()));
    expect(mocks.draft).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('failure to queue DOES NOT overturn the turn (and becomes an error log)', async () => {
    mocks.enqueue.mockRejectedValue(new Error('connection terminated'));
    await expect(run(pool(agent()))).resolves.toBeUndefined();
    expect(mocks.draft).toHaveBeenCalledOnce();
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('turno do operador NÃO foi enfileirado (assistido'),
      expect.anything(),
    );
  });
});
