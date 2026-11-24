import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

const requireRole = vi.fn();
vi.mock('@/lib/auth/require-role', () => ({ requireRole: (...a: unknown[]) => requireRole(...a) }));

const from = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from }) }));

import { GET } from './route';
import { NextRequest } from 'next/server';

function req(qs = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/v1/ai/evolution${qs}`);
}

/** What the fake records for EACH query, for the filter assertions. */
interface Spy {
  eq: Array<[string, unknown]>;
  gte: Array<[string, unknown]>;
  lte: Array<[string, unknown]>;
  order: Array<[string, string]>;
  tabelas: string[];
}

function fakeDb(
  byTable: Record<string, unknown[]> = {},
  errors: Record<string, string> = {},
): Spy {
  const spy: Spy = { eq: [], gte: [], lte: [], order: [], tabelas: [] };
  from.mockImplementation((table: string) => {
    spy.tabelas.push(table);
    const rows = byTable[table] ?? [];
    let head = false;
    const b: Record<string, unknown> = {};
    for (const m of ['not', 'limit', 'in']) b[m] = () => b;
    b.order = (col: string) => {
      spy.order.push([table, col]);
      return b;
    };
    b.select = (_columns: string, opts?: { head?: boolean }) => {
      head = opts?.head === true;
      return b;
    };
    b.eq = (col: string, val: unknown) => {
      spy.eq.push([col, val]);
      return b;
    };
    b.gte = (col: string, val: unknown) => {
      spy.gte.push([col, val]);
      return b;
    };
    b.lte = (col: string, val: unknown) => {
      spy.lte.push([col, val]);
      return b;
    };
    b.then = (resolve: (v: unknown) => void) =>
      resolve(
        errors[table]
          ? { data: null, count: null, error: { message: errors[table] } }
          : { data: head ? null : rows, count: rows.length, error: null },
      );
    return b;
  });
  return spy;
}

beforeEach(() => {
  requireRole.mockReset();
  from.mockReset();
  requireRole.mockResolvedValue({ ok: true, org: { orgId: 'org-1' }, user: { idioma: 'pt-BR' } });
  fakeDb();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/v1/ai/evolution', () => {
  it('refuses anyone who is not a manager', async () => {
    requireRole.mockResolvedValue({ ok: false, response: new Response('nao', { status: 403 }) });
    const r = await GET(req());
    expect(r.status).toBe(403);
  });

  it('refuses a malformed interval with 422', async () => {
    const r = await GET(req('?from=ontem'));
    expect(r.status).toBe(422);
  });

  it('returns the aggregated payload without double-nesting', async () => {
    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    expect(r.status).toBe(200);
    const body = await r.json();
    // `ok()` already wraps it in { data } — a `data.data` here is the double-nest bug.
    expect(body.data.range).toEqual({ from: '2026-07-01', to: '2026-07-03' });
    expect(body.data.data).toBeUndefined();
    expect(body.data.gaps).toBeDefined();
  });

  it('every query filters by the organization from the JWT', async () => {
    const spy = fakeDb();
    await GET(req('?from=2026-07-01&to=2026-07-03'));

    const orgFilters = spy.eq.filter(([c]) => c === 'organization_id');
    expect(orgFilters.length).toBeGreaterThan(0);
    expect(orgFilters.every(([, v]) => v === 'org-1')).toBe(true);
    // No table may be read without the org filter: one extra query than
    // org filters means exactly one open tenant read.
    expect(orgFilters.length).toBe(spy.tabelas.length);
  });

  it('every date read uses the SAME interval as the returned range', async () => {
    // Counters count EVERYTHING the route delivers; the series only cover the days of the
    // range. Fetching outside the window disappears from the chart and stays in the card.
    const spy = fakeDb();
    await GET(req('?from=2026-07-01&to=2026-07-03'));

    expect(spy.gte.every(([, v]) => v === '2026-07-01T00:00:00.000Z')).toBe(true);
    expect(spy.lte.every(([, v]) => v === '2026-07-03T23:59:59.999Z')).toBe(true);
    expect(spy.gte.length).toBe(spy.tabelas.length - 1);
    expect(spy.lte.length).toBe(spy.tabelas.length - 1);
  });

  it('adds up BOTH handoff sources — the two runtimes record in different places', async () => {
    fakeDb({
      messages: [{}, {}, {}, {}, {}, {}, {}, {}],
      agent_inbox_items: [{}, {}],
      event_log: [{}],
    });
    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    const body = await r.json();
    expect(body.data.outcome.handoff_rate).toBe(3 / 8);
  });

  it('asserts the filters that define numerator and denominator', async () => {
    // Without this, deleting `.eq("direction","inbound")` leaves the suite green and starts
    // counting OUTBOUND messages in the handoff rate denominator.
    const spy = fakeDb();
    await GET(req('?from=2026-07-01&to=2026-07-03'));
    const pairs = spy.eq.map(([c, v]) => `${c}=${String(v)}`);
    expect(pairs).toContain('direction=inbound');
    expect(pairs).toContain('kind=handoff');
    expect(pairs).toContain('event_type=ai.handoff_triggered');
    expect(pairs).toContain('is_archived=false');
    // The embed also filters the org: the file header promises defense in
    // depth, and RLS isn't the promise — it's the net underneath it.
    expect(pairs).toContain('crm_pipelines.organization_id=org-1');
  });

  it('sorts before truncating and warns when the cap is reached', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ROW_CAP = 50_000;
    const spy = fakeDb({ llm_calls: Array.from({ length: ROW_CAP }, () => ({ cost_cents: 1 })) });

    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    expect(r.status).toBe(200);

    // Without ORDER BY, WHICH 50k rows come back is undefined: the series become an
    // arbitrary sample and the cost under-reports, looking like an exact number.
    expect(spy.order).toContainEqual(['llm_calls', 'created_at']);
    expect(spy.order).toContainEqual(['ai_router_decisions', 'created_at']);

    const warning = warn.mock.calls.find((c) => String(c[0]).includes('llm_calls'));
    expect(warning, 'teto batido tem que sinalizar, não passar por número exato').toBeDefined();
    expect(JSON.stringify(warning![1])).toContain('row cap');
  });

  it('adds up cost as a number even when the driver delivers numeric as a string', async () => {
    // `cost_cents` is `numeric`; a `+` over strings concatenates silently
    // ('12.5' + '30.25' = '12.530.25' → NaN later, or worse, text in the JSON).
    fakeDb({ llm_calls: [{ cost_cents: '12.5' }, { cost_cents: '30.25' }, { cost_cents: null }] });
    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    const body = await r.json();
    expect(body.data.outcome.cost_cents).toBe(42.75);
  });

  it('derives the handoff rate from the count, not from the size of the page read', async () => {
    fakeDb({
      messages: [{}, {}, {}, {}],
      event_log: [{}],
    });
    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    const body = await r.json();
    expect(body.data.outcome.handoff_rate).toBe(0.25);
  });

  it('a source being down zeroes its block and names table + requestId in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fakeDb(
      { skill_activations: [{ created_at: '2026-07-02T10:00:00.000Z', skill_name: 'a' }] },
      { org_memory_entries: 'relation down' },
    );

    const r = await GET(req('?from=2026-07-01&to=2026-07-03'));
    expect(r.status).toBe(200);
    const body = await r.json();

    // The broken source's block zeros out; the others keep telling the story.
    expect(body.data.learned.memory_entries).toBe(0);
    expect(body.data.activity.by_skill).toEqual({ a: 1 });

    const call = warn.mock.calls.find((c) => String(c[0]).includes('org_memory_entries'));
    expect(call, 'a tabela que falhou precisa aparecer no log').toBeDefined();
    expect(JSON.stringify(call![1])).toContain(r.headers.get('X-Request-Id'));
  });
});
