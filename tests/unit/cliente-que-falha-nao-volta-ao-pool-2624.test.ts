import type pg from 'pg';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as CasosDeHumano from '@/lib/agent-engine/agent/human-cases';
import type * as SuporteDeImpersonate from '@/lib/impersonate/support';
import type * as Auditoria from '@/lib/audit';
import type * as RequisitoDePapel from '@/lib/auth/require-role';
import type * as SegredosDoWebhook from '@/lib/webhooks/secrets';
import type * as ChamadaDeModelo from '@/lib/agent-engine/edge/llm/run-model-call';
import type { Logger } from '@/lib/agent-engine/obs/logger';
import type { RoleCheck } from '@/lib/auth/require-role';
import type { AuthUser } from '@/lib/auth/types';

import { registrarRespostaDeCasoObsoleto } from '@/lib/atendimento/aviso-caso-obsoleto';
import { channelHealthTick } from '@/lib/agent-engine/health/circuit';
import { enforceHolds } from '@/lib/agent-engine/edge/crm/session-watchdog';
import { consultar } from '@/lib/external-db/conexao';
import { resolveCaseFromHuman } from '@/lib/agent-engine/agent/human-cases';
import { chatAboutAgent } from '@/lib/prospecting/agent-chat';
import { setupProspectingAgent } from '@/lib/prospecting/agent-setup';
import { prospectingAgentSetupSchema } from '@/lib/prospecting/agent-setup-schema';
import { mutateAgentSession } from '@/lib/prospecting/agent-session';
import { ProspectingError } from '@/lib/prospecting/provider';
import { withProspectingLock } from '@/lib/prospecting/store';
import { requireRole } from '@/lib/auth/require-role';
import { getRequestPool } from '@/lib/agent-engine/db/request-pool';

vi.mock(
  '@/lib/auth/require-role',
  async (importOriginal) => ({
    ...(await importOriginal<typeof RequisitoDePapel>()),
    requireRole: vi.fn(),
  }),
);
vi.mock('@/lib/agent-engine/db/request-pool', () => ({ getRequestPool: vi.fn() }));
vi.mock(
  '@/lib/audit',
  async (importOriginal) => ({
    ...(await importOriginal<typeof Auditoria>()),
    audit: vi.fn(async () => undefined),
  }),
);
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/ai/agents/router-members-http', () => ({
  replaceRouterMembersHttp: vi.fn(async () => undefined),
}));
vi.mock(
  '@/lib/agent-engine/edge/llm/run-model-call',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ChamadaDeModelo>()),
    runModelCall: vi.fn(),
  }),
);
vi.mock(
  '@/lib/webhooks/secrets',
  async (importOriginal) => ({
    ...(await importOriginal<typeof SegredosDoWebhook>()),
    decryptWebhookSecret: vi.fn(() => Promise.resolve('chave-em-claro')),
    encryptWebhookSecret: vi.fn(() => Promise.resolve('cifrado')),
  }),
);

vi.mock('@/lib/impersonate/support', async (importOriginal) => ({
  ...(await importOriginal<typeof SuporteDeImpersonate>()),
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock('@/lib/agent-engine/agent/human-cases', async (importOriginal) => ({
  ...(await importOriginal<typeof CasosDeHumano>()),
  resolveCaseFromHuman: vi.fn(),
}));


vi.mock('@/lib/ai/agents/publish', () => ({ publishAgentVersion: vi.fn() }));
vi.mock('@/lib/ai/agents/create-draft', () => ({ createMcpAgentDraft: vi.fn() }));
vi.mock('@/lib/ai/runtime/agent', () => ({ chaveDePlataforma: vi.fn() }));
vi.mock('@/lib/ai/agents/capacidades-padrao', () => ({
  capacidadesPadraoDoOnboarding: () => ['crm_get_lead'],
}));

const MESSAGE = 'Query read timeout';
const ORG = '10000000-0000-4000-8000-000000000001';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const CASE_ID = '33333333-3333-4333-8333-333333333333';
const CHANNEL = '30000000-0000-4000-8000-000000000001';
const CAMPAIGN = '20000000-0000-4000-8000-000000000001';
const ROUTER = '44444444-4444-4444-8444-444444444444';
const AGENT = '55555555-5555-4555-8555-555555555555';

interface CustomerFalse {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

function customerFalse(failureIn?: string, rows: Array<[string, unknown[]]> = []): CustomerFalse {
  return {
    query: vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase();
      if (failureIn !== undefined && s.includes(failureIn)) throw new Error(MESSAGE);
      const find = rows.find(([sub]) => s.includes(sub));
      return { rows: find?.[1] ?? [], rowCount: 1 };
    }),
    release: vi.fn(),
  };
}

function poolFalse(customer: CustomerFalse, rowsPool: unknown[] = []): pg.Pool {
  return {
    connect: vi.fn(async () => customer),
    query: vi.fn(async () => ({ rows: rowsPool, rowCount: rowsPool.length })),
  } as unknown as pg.Pool;
}


function releasedWithError(customer: CustomerFalse, message = MESSAGE): void {
  expect(customer.release, 'release deveria ser chamado UMA vez').toHaveBeenCalledTimes(1);
  const released = customer.release.mock.calls[0]?.[0];
  expect(released, 'o cliente voltou ao pool SEM erro — é o bug da #2624').toBeInstanceOf(Error);
  expect((released as Error).message).toBe(message);
}


function releasedWithoutError(customer: CustomerFalse): void {
  expect(customer.release, 'release deveria ser chamado UMA vez').toHaveBeenCalledTimes(1);
  expect(customer.release.mock.calls[0]?.[0]).toBeUndefined();
}

function commandsOfTransaction(customer: CustomerFalse): string[] {
  return customer.query.mock.calls.map(([sql]) => String(sql).toLowerCase().trim());
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('#2624 · store.ts (withProspectingLock)', () => {
  it('the try-lock that rejects releases the client WITH an error', async () => {
    const customer = customerFalse('pg_try_advisory_lock');
    const pool = poolFalse(customer);

    await expect(withProspectingLock(pool, ORG, async () => 'nunca')).rejects.toThrow(MESSAGE);


    expect(commandsOfTransaction(customer)).not.toContain(
      'select pg_advisory_unlock(hashtextextended($1,0))',
    );
    releasedWithError(customer);
  });

  it('the unlock that rejects releases the client WITH an error — the lock dies with the connection', async () => {
    const customer = customerFalse('pg_advisory_unlock', [
      ['pg_try_advisory_lock', [{ locked: true }]],
    ]);
    const pool = poolFalse(customer);


    await expect(withProspectingLock(pool, ORG, async () => 'feito')).resolves.toBe('feito');

    releasedWithError(customer);
  });

  it('the fn that fails releases the client WITH an error, after unlocking', async () => {
    const customer = customerFalse(undefined, [['pg_try_advisory_lock', [{ locked: true }]]]);
    const pool = poolFalse(customer);

    await expect(
      withProspectingLock(pool, ORG, async () => {
        throw new ProspectingError('deu ruim na operação');
      }),
    ).rejects.toThrow('deu ruim na operação');

    expect(commandsOfTransaction(customer)).toContain(
      'select pg_advisory_unlock(hashtextextended($1,0))',
    );
    releasedWithError(customer, 'deu ruim na operação');
  });

  it('happy path: unlocks and releases the client WITHOUT error', async () => {
    const customer = customerFalse(undefined, [['pg_try_advisory_lock', [{ locked: true }]]]);
    const pool = poolFalse(customer);

    await expect(withProspectingLock(pool, ORG, async () => 'ok')).resolves.toBe('ok');

    releasedWithoutError(customer);
  });
});

const ACTOR = { orgId: ORG, userId: USER_ID, requestId: 'req-2624' };

describe('#2624 · agent-session.ts (mutateAgentSession)', () => {
  it('the advisory lock that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('pg_advisory_xact_lock');
    const pool = poolFalse(customer);

    await expect(
      mutateAgentSession(pool, ACTOR, CAMPAIGN, 7, (current) => current),
    ).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      expect.stringContaining('pg_advisory_xact_lock'),
      'rollback',
    ]);
    releasedWithError(customer);
  });
});

describe('#2624 · agent-chat.ts (chatAboutAgent)', () => {
  it('the query that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('from prospecting_campaigns');
    const pool = poolFalse(customer);

    await expect(
      chatAboutAgent(
        pool,
        ORG,
        { campaign_id: CAMPAIGN, messages: [{ role: 'user', content: 'Monte o agente.' }] },
        () => true,
      ),
    ).rejects.toThrow(MESSAGE);

    releasedWithError(customer);
  });
});

describe('#2624 · obsolete-case-warning.ts (registerObsoleteCaseResponse)', () => {
  it('the resolution that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse();
    const pool = poolFalse(customer);
    vi.mocked(resolveCaseFromHuman).mockRejectedValueOnce(new Error(MESSAGE));

    await expect(
      registrarRespostaDeCasoObsoleto(pool, ORG, CASE_ID, USER_ID, 'respondido'),
    ).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual(['begin', 'rollback']);
    releasedWithError(customer);
  });
});

const LOG: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function poolCircuito(customer: CustomerFalse): pg.Pool {
  return {


    connect: vi.fn().mockResolvedValueOnce(customer).mockResolvedValue(customerFalse()),

    query: vi.fn(async (sql: string) => {
      const s = String(sql).toLowerCase();
      if (s.includes('health_knobs')) return { rows: [], rowCount: 0 };
      if (s.includes('with cut')) return { rows: [], rowCount: 0 };
      if (s.includes('channel_session_health'))
        return {
          rows: [{ organization_id: ORG, channel_session_id: CHANNEL }],
          rowCount: 1,
        };
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as pg.Pool;
}

describe('#2624 · health/circuit.ts (evaluateSession via channelHealthTick)', () => {
  it('the select with for update that rejects releases the client WITH error', async () => {
    const customer = customerFalse('for update');
    const pool = poolCircuito(customer);


    const tick = await channelHealthTick(pool, LOG);

    expect(tick.evaluated).toBe(0);
    expect(LOG.error).toHaveBeenCalled();
    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      expect.stringContaining('for update'),
      'rollback',
    ]);
    releasedWithError(customer);
  });
});

describe('#2624 · session-watchdog.ts (enforceHolds)', () => {
  it('the release that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('update job_queue');

    const pool = poolFalse(customer);

    await expect(enforceHolds(pool)).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      expect.stringContaining('update job_queue'),
      'rollback',
    ]);
    releasedWithError(customer);
  });

  it('happy path: no job released, commit and release without error', async () => {
    const customer = customerFalse();
    const pool = poolFalse(customer);

    await enforceHolds(pool);

    expect(commandsOfTransaction(customer).at(-1)).toBe('commit');
    releasedWithoutError(customer);
  });
});

const AUTHORIZATION: RoleCheck = {
  ok: true,
  user: {
    id: USER_ID,
    email: 'u@example.com',
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: 'en',
    organizations: [{ organization_id: ORG, organization_name: 'Org', role: 'admin' }],
  } as AuthUser,
  org: { orgId: ORG, name: 'Org', role: 'admin' },
};

const MEMBER = {
  agent_id: AGENT,
  intent_name: 'saudar',
  intent_description: 'Sauda o cliente',
  examples: [],
  flow_pointer_id: null,
  pipeline_id: null,
  stage_id: null,
};

describe('#2624 · routers/[id]/members/route.ts (PUT members)', () => {
  it('writing that rejects releases the client WITH an error and the route responds 500', async () => {
    vi.stubEnv('SUPABASE_DB_URL', 'postgresql://postgres@127.0.0.1:5432/db');
    vi.mocked(requireRole).mockResolvedValue(AUTHORIZATION);
    const customer = customerFalse('delete from ai_router_members', [
      ['select id,config,is_active', [{ id: ROUTER, config: {}, is_active: true }]],
      ['from ai_agents', [{ id: AGENT }]],
    ]);
    vi.mocked(getRequestPool).mockReturnValue({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      connect: vi.fn(async () => customer),
    } as unknown as ReturnType<typeof getRequestPool>);

    const { PUT } = await import('@/app/api/v1/ai/routers/[id]/members/route');
    const req = new NextRequest(`http://localhost/api/v1/ai/routers/${ROUTER}/members`, {
      method: 'PUT',
      body: JSON.stringify({ members: [MEMBER] }),
    });
    const response = await PUT(req, { params: Promise.resolve({ id: ROUTER }) });

    expect(response.status).toBe(500);
    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      expect.stringContaining('for update'),
      expect.stringContaining('from ai_agents'),
      expect.stringContaining('delete from ai_router_members'),
      'rollback',
    ]);
    releasedWithError(customer);
  });
});

const INPUT_SETUP = prospectingAgentSetupSchema.parse({
  request_id: ORG,
  campaign_id: CAMPAIGN,
  name: 'Consultor comercial',
  tone: 'cordial',
  instruction: 'Oferecer diagnóstico de atendimento comercial',
  qualification: 'Necessidade confirmada e interesse em conversar',
  channel_session_id: CHANNEL,
  pipeline_id: ORG,
  stage_id: ORG,
  qualified_stage_id: CHANNEL,
});

describe('#2624 · agent-setup.ts (setupProspectingAgent)', () => {
  it('the lock query that rejects releases the client WITH an error', async () => {
    const customer = customerFalse('pg_advisory_lock');
    const pool = poolFalse(customer);

    await expect(
      setupProspectingAgent(pool, {} as never, { orgId: ORG, userId: USER_ID, requestId: ORG }, INPUT_SETUP),
    ).rejects.toThrow("Couldn't prepare the agent. Check the settings and try again.");


    expect(commandsOfTransaction(customer)).toContain('rollback');
    releasedWithError(customer);
  });
});

describe('#2624 · external-db/conexao.ts (consult)', () => {
  it('the query within the BEGIN READ ONLY that rejects releases the client WITH an error', async () => {
    const customer = customerFalse('from clientes');
    const pool = poolFalse(customer);

    await expect(consultar(pool, 'select nome from clientes')).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual([
      'begin read only',
      expect.stringContaining('statement_timeout'),
      expect.stringContaining('lock_timeout'),
      expect.stringContaining('idle_in_transaction_session_timeout'),
      expect.stringContaining('from clientes'),
      'rollback',
    ]);
    releasedWithError(customer);
  });

  it('happy path: commit and release the client WITHOUT error', async () => {
    const customer = customerFalse(undefined, [['select nome from clientes', [{ nome: 'Ana' }]]]);
    const pool = poolFalse(customer);

    const r = await consultar<{ nome: string }>(pool, 'select nome from clientes');

    expect(r.rows).toEqual([{ nome: 'Ana' }]);
    expect(commandsOfTransaction(customer)).toContain('commit');
    releasedWithoutError(customer);
  });
});
