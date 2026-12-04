import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  emHandoff: vi.fn(async () => false),
  passagem: vi.fn(async (...args: unknown[]) => {}),
  aviso: vi.fn(async (...args: unknown[]) => ({ avisado: true as const })),
  roteador: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isLeadInHandoff: mocks.emHandoff,
  performHumanHandoff: mocks.passagem,
}));
vi.mock('@/lib/agent-engine/agent/aviso-de-escalacao', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  notifyLeadAfterLoadingContact: mocks.aviso,
}));
vi.mock('@/lib/agent-engine/agent/resolve-turn-agent', () => ({ resolveConversationTurn: mocks.roteador }));
vi.mock('@/lib/ai/elegibilidade/consulta-pg', () => ({ decidirElegibilidadeDaConversa: vi.fn(async () => null) }));

import { createInboundTurnHandler, type InboundTurnDeps } from '@/lib/agent-engine/agent/inbound-turn';

const ids = {
  org: '12000000-0000-4000-8000-000000000001', contact: '12000000-0000-4000-8000-000000000002',
  conversation: '12000000-0000-4000-8000-000000000003', channel: '12000000-0000-4000-8000-000000000004',
  job: '12000000-0000-4000-8000-000000000005',
};
const job = {
  id: ids.job, organization_id: ids.org, contact_id: ids.contact, kind: 'inbound_turn',
  payload: { conversation_id: ids.conversation, contact_id: ids.contact, channel_session_id: ids.channel,
    inbound_message_id: '12000000-0000-4000-8000-000000000006', crm_event_id: '12000000-0000-4000-8000-000000000007' },
};
const deps = {
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  llmCfg: {}, crmCfg: {}, knobs: {},
  channel: () => ({}),
} as unknown as InboundTurnDeps;

const ARRIVED_TO_ROUTER = new Error('roteador chamado');

function pool(layer: boolean | 'falha', message: string) {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('org_guardrail_layers')) {
        if (layer === 'falha') throw new Error('banco fora do ar');
        return { rows: [{ enabled: layer }] };
      }
      if (sql.includes('from messages m')) return { rows: [{ body: message }] };
      return { rows: [] };
    }),
  };
}
const run = (p: ReturnType<typeof pool>) =>
  createInboundTurnHandler(deps)(job as never, p as never, { workerId: 'worker' });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.roteador.mockRejectedValue(ARRIVED_TO_ROUTER);
});

describe('commercial restriction before the router', () => {
  it('on + price request: notifies the customer, passes it on to the team and does not call the router', async () => {
    await run(pool(true, 'Quanto custa o óculos?'));
    expect(mocks.roteador).not.toHaveBeenCalled();
    expect(mocks.aviso).toHaveBeenCalledOnce();
    expect(mocks.aviso.mock.calls[0]?.[2]).toMatchObject({ motivo: 'outro' });
    expect(mocks.passagem).toHaveBeenCalledOnce();
    expect(mocks.passagem.mock.calls[0]?.[2]).toMatchObject({ avisoAoLead: { avisado: true } });

    expect(mocks.aviso.mock.invocationCallOrder[0]).toBeLessThan(mocks.passagem.mock.invocationCallOrder[0]!);
  });

  it('reading that overflows knocks down the shift: no one responds and nothing is released', async () => {
    await expect(run(pool('falha', 'Quanto custa?'))).rejects.toThrow('banco fora do ar');
    expect(mocks.roteador).not.toHaveBeenCalled();
    expect(mocks.aviso).not.toHaveBeenCalled();
    expect(mocks.passagem).not.toHaveBeenCalled();
  });

  it.each([
    ['desligada', false, 'Quanto custa?'],
    ['ligada, mas a mensagem é de agenda', true, 'Pode ser dia 15.10 às 14.30?'],
  ] as const)('%s: goes to the router', async (caseValue, layer, message) => {
    await expect(run(pool(layer, message))).rejects.toBe(ARRIVED_TO_ROUTER);
    expect(mocks.aviso).not.toHaveBeenCalled();
    expect(mocks.passagem).not.toHaveBeenCalled();
  });
});
