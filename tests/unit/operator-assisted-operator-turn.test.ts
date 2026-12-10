import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishedAgentConfig } from '@/lib/agent-engine/agent/agent-config';

const mocks = vi.hoisted(() => ({
  handoff: vi.fn(), byId: vi.fn(), mcp: vi.fn(), model: vi.fn(), cleanup: vi.fn(), operation: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(), isLeadInHandoff: mocks.handoff,
}));
vi.mock('@/lib/agent-engine/agent/agent-config', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(), loadPublishedAgentConfigById: mocks.byId,
}));
vi.mock('@/lib/agent-engine/edge/crm/mcp-tools', () => ({ buildMcpTurnTools: mocks.mcp }));
vi.mock('@/lib/agent-engine/edge/llm/run-model-call', () => ({ runModelCall: mocks.model }));
vi.mock('@/lib/agent-engine/agent/org-time-zone', () => ({ organizationTimeZone: vi.fn(async () => 'UTC') }));
vi.mock('@/lib/customer-service/fronteira-server', () => ({
  currentExecutionBoundary: () => undefined, setExecutionAgentOperation: mocks.operation, guardServiceEffect: vi.fn(),
}));

import { createOperatorTurnHandler } from '@/lib/agent-engine/agent/operator-turn';
import type { InboundTurnDeps } from '@/lib/agent-engine/agent/inbound-turn';

const ids = {
  org: '22000000-0000-4000-8000-000000000001', contact: '22000000-0000-4000-8000-000000000002',
  conversation: '22000000-0000-4000-8000-000000000003', origin: '22000000-0000-4000-8000-000000000004',
  job: '22000000-0000-4000-8000-000000000005', agent: '22000000-0000-4000-8000-000000000006',
};
const job = {
  id: ids.job, organization_id: ids.org, contact_id: ids.contact, kind: 'operator_turn',
  payload: { conversation_id: ids.conversation, origin_job_id: ids.origin, agent_id: ids.agent, trigger: 'assistido' },
};
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const deps = { log, llmCfg: {}, crmCfg: {}, knobs: {} } as unknown as InboundTurnDeps;

const TOOLS = ['crm_move_lead_stage', 'crm_update_lead', 'crm_manage_tags', 'crm_list_stages'];

const REMOTE_OF_READING = 'mcp_externo:leitura:buscar_pedido';
const OF_OUTPUT = [
  'crm_start_conversation_and_send',
  'crm_send_whatsapp_message',
  'crm_schedule_followup',
  'crm_enroll_followup_flow',
  'crm_book_appointment',
  'crm_find_and_book_appointment',
  'crm_reschedule_appointment',
  'crm_confirm_appointment',
  'mcp_externo:escrita:cancelar_pedido',
  'mcp_externo:22000000-0000-4000-8000-0000000000aa:escrita:enviar_email',
];
const agent = (extra: Partial<PublishedAgentConfig> = {}): PublishedAgentConfig =>
  ({
    agentId: ids.agent, versionId: 'v1', operationRevision: null, operationMode: 'assisted', pausedAt: null,
    operatorEnabled: true, operatorToolIds: TOOLS, operatorModel: null, model: 'm', maxSteps: 4,
    provider: 'openai', credentialId: 'cred-1', ...extra,
  }) as unknown as PublishedAgentConfig;


const pool = () => ({ query: vi.fn(async () => ({ rows: [] })) });
const run = (p: ReturnType<typeof pool>) =>
  createOperatorTurnHandler(deps)(job as never, p as never, { workerId: 'worker' });


function outcomeRecorded(p: ReturnType<typeof pool>): Record<string, unknown> | undefined {
  const call = (p.query.mock.calls as unknown as Array<[string, unknown[]?]>).find(([sql]) =>
    sql.includes("'agent.operator_turn'"),
  );
  const json = call?.[1]?.[2];
  return typeof json === 'string' ? (JSON.parse(json) as Record<string, unknown>) : undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handoff.mockResolvedValue(false);
  mocks.byId.mockResolvedValue(agent());
  mocks.cleanup.mockResolvedValue(undefined);
  mocks.mcp.mockResolvedValue({ tools: {}, toolIds: TOOLS, cleanup: mocks.cleanup });
  mocks.model.mockResolvedValue({ result: { steps: [{ toolCalls: [{ toolName: 'crm_move_lead_stage' }] }] } });
});

describe('agent in assisted mode', () => {
  it('the RODA Operator (before: `operationMode === "assisted"` gave return)', async () => {
    const p = pool();
    await run(p);
    expect(mocks.model).toHaveBeenCalledOnce();
    expect(outcomeRecorded(p)).toMatchObject({ desfecho: 'agiu' });
    expect(mocks.cleanup).toHaveBeenCalledOnce();
  });

  it('only receives the hand of the Operator — the 4 CRM tools', async () => {
    await run(pool());

    const hand = mocks.mcp.mock.calls[0]![2] as { toolIds: string[] };
    expect(hand.toolIds).toEqual(TOOLS);
  });

  it('with EXIT tools marked on his list, the hand arrives WITHOUT them', async () => {
    mocks.byId.mockResolvedValue(
      agent({ operatorToolIds: [...TOOLS, ...OF_OUTPUT, REMOTE_OF_READING] }),
    );
    await run(pool());

    const hand = mocks.mcp.mock.calls[0]![2] as { toolIds: string[] };
    expect(hand.toolIds).toEqual([...TOOLS, REMOTE_OF_READING]);
  });

  it('the remote marked reading only enters if MOUNTED as reading (remotesSoReading)', async () => {
    await run(pool());

    expect(mocks.mcp.mock.calls[0]![4]).toMatchObject({ remotasSoLeitura: true });
  });
});

describe('controls — what keeps blocking', () => {
  it('PAUSED agent continues without running the Operator', async () => {
    mocks.byId.mockResolvedValue(agent({ pausedAt: new Date('2026-11-01T00:00:00Z') as never }));
    const p = pool();
    await run(p);
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.mcp).not.toHaveBeenCalled();
  });

  it('Disconnected Operator role continues without calling model', async () => {
    mocks.byId.mockResolvedValue(agent({ operatorEnabled: false }));
    const p = pool();
    await run(p);
    expect(mocks.model).not.toHaveBeenCalled();
    expect(outcomeRecorded(p)).toMatchObject({ desfecho: 'pulado', porque: 'papel_desligado' });
  });

  it('lead in human handoff: the Operator continues WITHOUT running (outside this cutout)', async () => {
    mocks.handoff.mockResolvedValue(true);
    const p = pool();
    await run(p);
    expect(mocks.model).not.toHaveBeenCalled();
    expect(outcomeRecorded(p)).toMatchObject({ desfecho: 'pulado', porque: 'handoff_humano' });
  });

  it('AUTOMATIC agent with the same list: exit tools remain at hand', async () => {
    mocks.byId.mockResolvedValue(
      agent({ operationMode: 'automatic', operatorToolIds: [...TOOLS, ...OF_OUTPUT] }),
    );
    await run(pool());

    const hand = mocks.mcp.mock.calls[0]![2] as { toolIds: string[] };
    expect(hand.toolIds).toEqual([...TOOLS, ...OF_OUTPUT]);
    expect(mocks.mcp.mock.calls[0]![4]).toMatchObject({ remotasSoLeitura: false });
  });

  it('lead without handoff and automatic agent: runs as usual (positive control)', async () => {
    mocks.byId.mockResolvedValue(agent({ operationMode: 'autonomous' as never }));
    await run(pool());
    expect(mocks.model).toHaveBeenCalledOnce();
  });
});
