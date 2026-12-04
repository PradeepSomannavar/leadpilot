import type pg from 'pg';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as SuporteDeImpersonate from '@/lib/impersonate/support';

import { markAwaitingLead } from '@/lib/agent-engine/agent/human-cases';
import { seedPlatformPlaybook } from '@/lib/agent-engine/agent/playbook-seed';
import { tickCron, type CronTickConfig } from '@/lib/agent-engine/cron/scheduler';
import { getRequestPool } from '@/lib/agent-engine/db/request-pool';
import { runBeforeSend, type RunBeforeSendArgs } from '@/lib/agent-engine/guardrails/before-send';
import type { Logger } from '@/lib/agent-engine/obs/logger';
import { claimJobs, completeJob } from '@/lib/agent-engine/queue/queue';
import { requireRole, type RoleCheck } from '@/lib/auth/require-role';
import type { AuthUser } from '@/lib/auth/types';

vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn() }));
vi.mock('@/lib/agent-engine/db/request-pool', () => ({ getRequestPool: vi.fn() }));
vi.mock('@/lib/audit', () => ({ audit: vi.fn(async () => undefined) }));
vi.mock('@/lib/agent-engine/agent/human-cases', () => ({
  resolveCaseFromHuman: vi.fn(),
  markAwaitingLead: vi.fn(),
  escalateCase: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', () => ({
  performHumanHandoff: vi.fn(async () => undefined),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn(() => ({})) }));

vi.mock('@/lib/impersonate/support', async (importOriginal) => ({
  ...(await importOriginal<typeof SuporteDeImpersonate>()),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => 'f2200000-0000-4000-8000-000000000099'),
}));

const MESSAGE = 'Query read timeout';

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


function releasedWithError(customer: CustomerFalse): void {
  expect(customer.release, 'release deveria ser chamado UMA vez').toHaveBeenCalledTimes(1);
  const released = customer.release.mock.calls[0]?.[0];
  expect(released, 'o cliente voltou ao pool SEM erro — é o bug da #2506').toBeInstanceOf(Error);
  expect((released as Error).message).toBe(MESSAGE);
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

describe('#2506 · queue.ts (claimJobs e completeJob)', () => {
  it('claimJobs: the advisory lock that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('pg_advisory_xact_lock');
    const pool = poolFalse(customer);

    await expect(claimJobs(pool, { workerId: 'w1', maxConcurrency: 2 })).rejects.toThrow(MESSAGE);


    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      'select pg_advisory_xact_lock($1)',
      'rollback',
    ]);
    releasedWithError(customer);
  });

  it('claimJobs: happy path returns the job and releases the client WITHOUT error', async () => {

    const customer = customerFalse(undefined, [["set status = 'running'", [{ id: 'job-1' }]]]);
    const pool = poolFalse(customer);

    const jobs = await claimJobs(pool, { workerId: 'w1', maxConcurrency: 2 });

    expect(customer.query).toHaveBeenCalledWith(expect.stringContaining("set status = 'running'"), [2, 'w1']);
    expect(jobs).toEqual([{ id: 'job-1' }]);
    expect(commandsOfTransaction(customer)).toContain('commit');
    releasedWithoutError(customer);
  });

  it('completeJob: writing that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse("set status = 'done'");
    const pool = poolFalse(customer);

    await expect(completeJob(pool, 'job-1', 'w1')).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toContain('rollback');
    releasedWithError(customer);
  });

  it('completeJob: happy path commits and releases the client WITHOUT error', async () => {
    const customer = customerFalse();
    const pool = poolFalse(customer);

    await completeJob(pool, 'job-1', 'w1');

    expect(commandsOfTransaction(customer)).toContain('commit');
    releasedWithoutError(customer);
  });
});

function argsShift(pool: pg.Pool, extras: Partial<RunBeforeSendArgs> = {}): RunBeforeSendArgs {
  return {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    jobId: '00000000-0000-4000-8000-000000000003',
    channelSessionId: '00000000-0000-4000-8000-000000000004',
    body: 'Olá! Segue o orçamento que você pediu.',
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date('2026-09-17T12:00:00.000Z'),
    rng: () => 0,
    sleep: async () => {},
    gates: [],
    send: async () => ({ kind: 'sent', idempotencyKey: 'k', messageId: 'm' }),
    ...extras,
  };
}

describe('#2506 · before-send.ts (lock by number + send)', () => {
  it('waiting for the lock that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('pg_advisory_xact_lock');
    const pool = poolFalse(customer);

    await expect(runBeforeSend(argsShift(pool))).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      'select pg_advisory_xact_lock(hashtext($1))',
      'rollback',
    ]);
    releasedWithError(customer);
  });

  it('happy path: send, commit and release the client WITHOUT error', async () => {
    const customer = customerFalse();
    const pool = poolFalse(customer);

    const r = await runBeforeSend(argsShift(pool));

    expect(r.status).toBe('sent');
    expect(commandsOfTransaction(customer)).toContain('commit');
    releasedWithoutError(customer);
  });
});

const LOG: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const CFG: CronTickConfig = {
  batchSize: 1,
  staggerWindowMs: 60_000,
  retryBaseMs: 10_000,
  now: () => Date.parse('2026-09-17T12:00:00.000Z'),
};

const CRON_ROW = {
  id: 'cron-1',
  organization_id: '00000000-0000-4000-8000-000000000001',
  contact_id: '00000000-0000-4000-8000-000000000002',
  kind: 'every',
  interval_ms: '60000',
  cron_expr: null,
  tz: 'America/Sao_Paulo',
  job_kind: 'followup_turn',
  payload: {},
  next_run_at: new Date('2026-09-17T11:59:00.000Z'),
  enabled: true,
  attempts: 0,
  max_attempts: 5,
  last_error: null,
  created_at: new Date('2026-09-01T00:00:00.000Z'),
  updated_at: new Date('2026-09-01T00:00:00.000Z'),
  operante: true,
};

describe('#2506 · cron/scheduler.ts (fireOneDue)', () => {
  it('the select that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('for update skip locked');
    const pool = poolFalse(customer);

    await expect(tickCron(pool, CFG, LOG)).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      expect.stringContaining('for update skip locked'),
      'rollback',
    ]);
    releasedWithError(customer);
  });

  it('happy path: fire, commit and release the client WITHOUT error', async () => {
    const customer = customerFalse(undefined, [
      ['from cron_jobs', [CRON_ROW]],
      ['insert into job_queue', [{ id: 'job-1' }]],
    ]);
    const pool = poolFalse(customer);

    const tick = await tickCron(pool, CFG, LOG);

    expect(tick.fired).toBe(1);
    expect(commandsOfTransaction(customer)).toContain('commit');
    releasedWithoutError(customer);
  });
});

describe('#2506 · playbook-seed.ts (seedPlatformPlaybook)', () => {
  it('the lock that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse('pg_advisory_xact_lock');
    const pool = poolFalse(customer);

    await expect(seedPlatformPlaybook(pool)).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toContain('rollback');
    releasedWithError(customer);
  });

  it('happy path: pointer already exists, commit and release the client WITHOUT error', async () => {
    const customer = customerFalse(undefined, [['playbook_pointers', [{}]]]);
    const pool = poolFalse(customer);

    const r = await seedPlatformPlaybook(pool);

    expect(r).toBe('kept');
    expect(commandsOfTransaction(customer)).toContain('commit');
    releasedWithoutError(customer);
  });
});

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const CASE_ID = '33333333-3333-4333-8333-333333333333';
const CONV_ID = '44444444-4444-4444-8444-444444444444';
const CONTACT_ID = '55555555-5555-4555-8555-555555555555';

const AUTHORIZATION: RoleCheck = {
  ok: true,
  user: {
    id: USER_ID,
    email: 'u@example.com',
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: 'en',
    organizations: [{ organization_id: ORG_ID, organization_name: 'Org', role: 'agent' }],
  } as AuthUser,
  org: { orgId: ORG_ID, name: 'Org', role: 'agent' },
};

function routeWithCustomer(customer: CustomerFalse): void {
  vi.mocked(requireRole).mockResolvedValue(AUTHORIZATION);
  vi.mocked(getRequestPool).mockReturnValue({
    query: vi.fn(async () => ({
      rows: [
        {
          status: 'awaiting_human',
          context_snapshot: null,
          title: 'Desconto especial',
          summary: 'Cliente quer 20%',
          blocker: 'Alçada',
          conversation_id: CONV_ID,
          contact_id: CONTACT_ID,
        },
      ],
      rowCount: 1,
    })),
    connect: vi.fn(async () => customer),
  } as unknown as ReturnType<typeof getRequestPool>);
}

function request(): NextRequest {
  return new NextRequest(`http://localhost/api/v1/ai/cases/${CASE_ID}/reply`, {
    method: 'POST',
    body: JSON.stringify({ action: 'need_lead_info', body: 'Qual o CPF do cliente?' }),
  });
}

async function callRoute(): Promise<Response> {
  const { POST } = await import('@/app/api/v1/ai/cases/[id]/reply/route');
  return POST(request(), { params: Promise.resolve({ id: CASE_ID }) });
}

describe('#2506 · cases/[id]/reply/route.ts (transition + enqueue)', () => {
  it('the transition that rejects releases the client WITH an error and the error goes up', async () => {
    const customer = customerFalse();
    routeWithCustomer(customer);
    vi.mocked(markAwaitingLead).mockRejectedValue(new Error(MESSAGE));

    await expect(callRoute()).rejects.toThrow(MESSAGE);

    expect(commandsOfTransaction(customer)).toEqual(['begin', 'rollback']);
    releasedWithError(customer);
  });

  it('happy path: transition, queue, commit and release the client WITHOUT error', async () => {
    const customer = customerFalse(undefined, [['insert into job_queue', [{ id: 'job-1' }]]]);
    routeWithCustomer(customer);
    vi.mocked(markAwaitingLead).mockResolvedValue(true);

    const response = await callRoute();

    expect(response.status).toBe(200);

    expect(commandsOfTransaction(customer)).toEqual([
      'begin',
      expect.stringContaining('insert into job_queue'),
      'commit',
    ]);
    releasedWithoutError(customer);
  });
});
