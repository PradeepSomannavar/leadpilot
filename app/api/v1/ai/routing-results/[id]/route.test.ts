import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { audit } from '@/lib/audit';
import { requireRole } from '@/lib/auth/require-role';
import { requireSupportWrite } from '@/lib/impersonate/support';
import { createAdminClient } from '@/lib/supabase/admin';
import { PATCH } from './route';

vi.mock('@/lib/audit', () => ({ audit: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn() }));
vi.mock('@/lib/impersonate/support', () => ({ requireSupportWrite: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
const ORG = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const ROUTER = '44444444-4444-4444-8444-444444444444';
const AGENT = '55555555-5555-4555-8555-555555555555';
let filters: Array<[string,string,unknown]>;
let wrote: Record<string,unknown> | null;
let found = true;

beforeEach(() => {
  vi.clearAllMocks(); filters = []; wrote = null; found = true;
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: 'u' }, org: { orgId: ORG } } as never);
  vi.mocked(createAdminClient).mockReturnValue({ from: (name: string) => {
    const chain = {
      select: () => chain,
      update: (v: Record<string,unknown>) => { wrote = v; return chain; },
      eq: (c: string, v: unknown) => { filters.push([name,c,v]); return chain; },
      maybeSingle: async () => ({ data: found ? name === 'jev_router_decisions'
        ? { id: ID, router_id: ROUTER, revisao: null, agent_id_esperado: null }
        : { agent_id: AGENT } : null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ error: null }),
    };
    return chain;
  } } as never);
});

async function request(body: Record<string,unknown>) {
  const req = new NextRequest(`http://localhost/api/v1/ai/routing-results/${ID}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const res = await PATCH(req, { params: Promise.resolve({ id: ID }) });
  return { status: res.status, body: await res.json() };
}

describe('human review of the decision', () => {
  it('saves the review with an agent from the same router, plus audit', async () => {
    const out = await request({ revisao: 'incorreto', agent_id_esperado: AGENT });
    expect(out.status).toBe(200);
    expect(wrote).toMatchObject({ revisao: 'incorreto', agent_id_esperado: AGENT });
    expect(filters).toContainEqual(['jev_router_decisions','organization_id',ORG]);
    expect(filters).toContainEqual(['ai_router_members','router_id',ROUTER]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai.router_decision_reviewed', organizationId: ORG }));
  });

  it('does not write another organization decision or accept an extra payload', async () => {
    found = false;
    expect((await request({ revisao: 'correto' })).status).toBe(404);
    expect(wrote).toBeNull();
    found = true;
    expect((await request({ revisao: 'correto', organization_id: ORG })).status).toBe(422);
    expect(wrote).toBeNull();
  });
});
