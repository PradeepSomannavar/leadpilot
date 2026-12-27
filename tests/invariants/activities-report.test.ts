import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "d0d0d0d0-0000-4000-8000-000000000001";
const ORG_B = "d0d0d0d0-0000-4000-8000-000000000002";

const USER_ONLY = "d0d0d0d0-1111-4000-8000-000000000001";

const USER_MULTI = "d0d0d0d0-1111-4000-8000-000000000002";

const PIPE = "d0d0d0d0-5555-4000-8000-000000000001";
const PIPE_B = "d0d0d0d0-5555-4000-8000-000000000002";
const STAGE = "d0d0d0d0-5555-4000-8000-000000000011";
const STAGE_B = "d0d0d0d0-5555-4000-8000-000000000012";
const LEAD = "d0d0d0d0-6666-4000-8000-000000000001";
const LEAD_B = "d0d0d0d0-6666-4000-8000-000000000002";


const TYPE = "note";
const TYPE_B = "lead_edited";


const ACTIVITIES = 3;
const ACTIVITIES_B = 5;

function seedOrg(
  org: string,
  tag: string,
  pipe: string,
  stage: string,
  lead: string,
  type: string,
  howmany: number,
  actor: string,
): string {
  return `
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${org}', 'rel-ativ-${tag}', 'Relatorio Invariante ${tag}', 'Rel ${tag}')
      on conflict (id) do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${pipe}', '${org}', 'Relatorio Invariante', 'rel-ativ')
      on conflict (id) do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${stage}', '${org}', '${pipe}', 'Novo', 'novo', 1000)
      on conflict (id) do nothing;
    -- owner_user_id NULL + papel manager: fn_can_view_lead devolve true por
    -- papel, então o que este arquivo mede é tenancy, não visibilidade por dono.
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
      values ('${lead}', '${org}', '${pipe}', '${stage}', 'Negocio do invariante ${tag}')
      on conflict (id) do nothing;
    insert into public.crm_lead_activities
      (id, organization_id, lead_id, type, source_module, actor_kind, performed_by_user_id, performed_at)
    select
      ('d0d0d0d0-7777-4000-8000-${tag}0000000000' || i::text)::uuid,
      '${org}', '${lead}', '${type}', 'invariante', 'user', '${actor}',
      now() - interval '1 hour'
    from generate_series(1, ${howmany}) as g(i)
    on conflict (id) do nothing;
  `;
}


function reportHow(userId: string, org: string): {
  total: number;
  tipos: string[];
  atores: string[];
  leads: string[];
} {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select public.fn_activity_report(
      '${org}'::uuid,
      now() - interval '1 day',
      now() + interval '1 minute',
      'UTC',
      500
    )::text;
  `);
  const rows = out.split("\n");
  const bruto = rows[rows.length - 1];
  if (bruto === undefined) throw new Error(`saída vazia do psql: ${out}`);
  const r = JSON.parse(bruto) as {
    total: number;
    by_type: Array<{ type: string }>;
    by_actor: Array<{ user_id: string | null }>;
    items: Array<{ lead_id: string | null }>;
  };
  return {
    total: r.total,
    tipos: r.by_type.map((t) => t.type),
    atores: r.by_actor.map((a) => a.user_id ?? "-"),
    leads: [...new Set(r.items.map((i) => i.lead_id ?? "-"))],
  };
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_ONLY}', 'rel-ativ-so-a@invariant.test'),
      ('${USER_MULTI}', 'rel-ativ-multi@invariant.test')
      on conflict (id) do nothing;
  `);
  sql(
    seedOrg(ORG, "a", PIPE, STAGE, LEAD, TYPE, ACTIVITIES, USER_ONLY) +
      seedOrg(ORG_B, "b", PIPE_B, STAGE_B, LEAD_B, TYPE_B, ACTIVITIES_B, USER_MULTI),
  );
  sql(`
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_ONLY}', '${ORG}', 'manager', now()),
      ('${USER_MULTI}', '${ORG}', 'manager', now()),
      ('${USER_MULTI}', '${ORG_B}', 'manager', now())
      on conflict do nothing;
  `);
});

describe("activity report — the function", () => {
  it("exists and is SECURITY INVOKER (the scope is RLS, not a parallel check)", () => {
    const row = sql(`
      select p.prosecdef
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_activity_report';
    `);
    expect(row).toBe("f");
  });

  it("is not reachable by anon key, and is reachable by anyone who has a session", () => {
    const anon = sql(
      `select has_function_privilege('anon', 'public.fn_activity_report(uuid,timestamptz,timestamptz,text,int)', 'EXECUTE');`,
    );
    const auth = sql(
      `select has_function_privilege('authenticated', 'public.fn_activity_report(uuid,timestamptz,timestamptz,text,int)', 'EXECUTE');`,
    );
    expect(anon).toBe("f");
    expect(auth).toBe("t");
  });

  it("has the index of the section by period (otherwise the report scans the entire org)", () => {
    const there = sql(
      `select exists(select 1 from pg_indexes where schemaname='public' and indexname='idx_lead_activities_org_perf');`,
    );
    expect(there).toBe("t");
  });
});

describe("activity report — isolation between organizations", () => {
  it("the person from BOTH organizations receives the total of what they requested, never the sum", () => {
    expect(reportHow(USER_MULTI, ORG).total).toBe(ACTIVITIES);
    expect(reportHow(USER_MULTI, ORG_B).total).toBe(ACTIVITIES_B);
  });

  it("what was done in B does not appear in 'what was done' in A", () => {
    const a = reportHow(USER_MULTI, ORG);
    expect(a.tipos).toContain(TYPE);
    expect(a.tipos).not.toContain(TYPE_B);
  });

  it("whoever worked at B does not appear in 'who did' at A", () => {
    const a = reportHow(USER_MULTI, ORG);
    expect(a.atores).toContain(USER_ONLY);
    expect(a.atores).not.toContain(USER_MULTI);
  });

  it("A's list does not bring any business from B", () => {
    const a = reportHow(USER_MULTI, ORG);
    expect(a.leads).toEqual([LEAD]);
  });

  it("whoever is not from B asks B and receives zero — and does not receive A instead", () => {
    const b = reportHow(USER_ONLY, ORG_B);
    expect(b.total).toBe(0);
    expect(b.leads).toEqual([]);
  });
});
