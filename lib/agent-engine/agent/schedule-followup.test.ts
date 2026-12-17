import { readFileSync } from 'node:fs';

import { describe, it, expect } from 'vitest';
import type pg from 'pg';

import { applyScheduleFollowup } from './schedule-followup';

function fakePool(pending: Array<{ id: string; promised_at: string | null }>): {
  db: pg.Pool;
  inserts: number;
} {
  let inserts = 0;
  const db = {
    async query(sql: string) {
      if (/insert into cron_jobs/i.test(sql)) {
        inserts += 1;
        return { rows: [{ id: 'cron-novo', next_run_at: new Date('2026-07-25T13:00:00Z') }] };
      }
      // guard SELECT
      return { rows: pending };
    },
  } as unknown as pg.Pool;
  return { db, get inserts() { return inserts; } } as { db: pg.Pool; inserts: number };
}

const CFG = {
  clock: () => new Date('2026-07-23T12:00:00Z'),
  knobs: { minAheadMs: 30 * 60_000, maxAheadMs: 30 * 86_400_000, staggerWindowMs: 60_000 },
};
const IDS = { tenantId: 'org-1', leadId: 'lead-1' };
const VALID = {
  reason: 'reconfirmar call',
  promised_at: '2026-07-25T13:00:00Z',
  promise: 'confirmar a call de diagnóstico',
  context_snapshot: null,
};

describe('applyScheduleFollowup — stacking guard (1 pending per lead)', () => {
  it('lead ALREADY has pending follow-up → already_pending, creates NO second follow-up', async () => {
    const p = fakePool([{ id: 'cron-existente', promised_at: '2026-07-25T10:00:00Z' }]);
    const res = await applyScheduleFollowup(p.db, CFG, IDS, VALID);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('esperava falha');
    expect(res.error.code).toBe('already_pending');
    expect(res.error.message).toContain('2026-07-25T10:00:00Z');
    expect(p.inserts).toBe(0); // o insert do cron NÃO rodou — sem empilhar
  });

  it('lead WITHOUT pending follow-up → schedules normally, creates 1', async () => {
    const p = fakePool([]);
    const res = await applyScheduleFollowup(p.db, CFG, IDS, VALID);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('esperava sucesso');
    expect(res.cronJobId).toBe('cron-novo');
    expect(p.inserts).toBe(1);
  });

  it('teaching requires ABSOLUTE dates, not "tomorrow"', async () => {
    const p = fakePool([{ id: 'x', promised_at: null }]);
    const res = await applyScheduleFollowup(p.db, CFG, IDS, VALID);
    if (res.ok) throw new Error('esperava falha');
    expect(res.error.message.toLowerCase()).toContain('absolute');
    expect(res.error.message).toContain('tomorrow');
  });
});

const ORG = 'org-1';
const CANDIDATES = [

  { id: 'lead-a', organization_id: ORG, pipeline_id: 'p1', status: 'open', last_activity_at: '2026-07-01T00:00:00Z', created_at: '2026-06-01T00:00:00Z', via: 'principal' },

  { id: 'lead-b', organization_id: ORG, pipeline_id: 'p1', status: 'open', last_activity_at: '2026-07-20T00:00:00Z', created_at: '2026-06-02T00:00:00Z', via: 'principal' },

  { id: 'lead-r', organization_id: ORG, pipeline_id: 'p1', status: 'open', last_activity_at: '2026-07-22T00:00:00Z', created_at: '2026-06-03T00:00:00Z', via: 'relacionado' },

  { id: 'lead-c', organization_id: ORG, pipeline_id: 'p2', status: 'open', last_activity_at: '2026-07-10T00:00:00Z', created_at: '2026-06-04T00:00:00Z', via: 'principal' },
];

const SCOPE = ['p1'];

function poolWithDeals() {
  const cron: unknown[][] = [];
  const activities: unknown[][] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (/insert into cron_jobs/i.test(sql)) {
        cron.push(params);
        return { rows: [{ id: 'cron-novo', next_run_at: new Date('2026-07-25T13:00:00Z') }] };
      }
      if (/insert into crm_lead_activities/i.test(sql)) {
        activities.push(params);
        return { rows: [] };
      }
      if (/from crm_leads l/i.test(sql)) return { rows: CANDIDATES };
      return { rows: [] }; // guard sem pendente, pipeline default ausente, event_log
    },
  } as unknown as pg.Pool;
  return { db, cron, atividades: activities };
}

async function dealFromRow(
  leadId: string | undefined,

  pipelineIds: readonly string[] | null = SCOPE,
) {
  const p = poolWithDeals();
  const res = await applyScheduleFollowup(
    p.db,
    CFG,
    { tenantId: ORG, leadId: 'contato-1', ...(pipelineIds !== null ? { pipelineIds } : {}) },
    leadId === undefined ? VALID : { ...VALID, lead_id: leadId },
  );
  expect(res.ok, JSON.stringify(res)).toBe(true);

  expect(p.cron).toHaveLength(1);
  expect(p.cron[0]![1]).toBe('contato-1');
  expect(p.atividades).toHaveLength(1);
  return p.atividades[0]![1]; // lead_id da linha da timeline
}

describe('applyScheduleFollowup — lead_id selects the timeline deal', () => {
  it('⭐ lead_id of this customer\'s primary deal: row belongs to it', async () => {
    expect(await dealFromRow('lead-a')).toBe('lead-a');
  });

  it('lead_id not belonging to this customer: schedules anyway; routing decides', async () => {
    expect(await dealFromRow('lead-de-outro-cliente')).toBe('lead-b');
  });

  it('lead_id of only a related deal is invalid; routing decides', async () => {
    expect(await dealFromRow('lead-r')).toBe('lead-b');
  });

  it('control: no lead_id uses normal routing', async () => {
    expect(await dealFromRow(undefined)).toBe('lead-b');
  });



  it('⭐ primary deal lead_id in a pipeline OUTSIDE scope: routing decides', async () => {
    expect(await dealFromRow('lead-c')).toBe('lead-b');
  });

  it('control: same deal with its pipeline in scope is accepted', async () => {
    expect(await dealFromRow('lead-c', ['p1', 'p2'])).toBe('lead-c');
  });

  it('empty scope (NO pipelines) or absent scope: ignores lead_id; routing decides', async () => {
    expect(await dealFromRow('lead-a', [])).toBe('lead-b');
    expect(await dealFromRow('lead-a', null)).toBe('lead-b');
  });

  it('turn wiring passes agent pipelines (source guard)', () => {
    const source = readFileSync('lib/agent-engine/agent/inbound-turn.ts', 'utf8');
    const i = source.indexOf('await applyScheduleFollowup(');
    expect(i, 'âncora `await applyScheduleFollowup(` sumiu do turno').toBeGreaterThan(-1);
    expect(source.slice(i, source.indexOf('raw,', i))).toMatch(
      /pipelineIds: agentConfig\?\.pipelineIds \?\? null/,
    );
  });
});
