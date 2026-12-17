import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG_PERF = "99999999-0000-4000-8000-000000000001";
const ORG_DEFAULT = "99999999-0000-4000-8000-000000000002";
const ORG_ALL = "99999999-0000-4000-8000-000000000003";
const ORG_OWN = "99999999-0000-4000-8000-000000000004";
const ORG_LIXO = "99999999-0000-4000-8000-000000000005";

const AGENT = "99999999-1111-4000-8000-000000000001";
const OBSERVADOR = "99999999-1111-4000-8000-000000000002";
const MANAGER = "99999999-1111-4000-8000-000000000003";
const OWNER = "99999999-1111-4000-8000-000000000004";
const FORASTEIRO = "99999999-1111-4000-8000-000000000005";
const PLATFORM = "99999999-1111-4000-8000-000000000006";

const SESSIONS: Record<string, string> = {
  [ORG_PERF]: "99999999-2222-4000-8000-000000000001",
  [ORG_DEFAULT]: "99999999-2222-4000-8000-000000000002",
  [ORG_ALL]: "99999999-2222-4000-8000-000000000003",
  [ORG_OWN]: "99999999-2222-4000-8000-000000000004",
  [ORG_LIXO]: "99999999-2222-4000-8000-000000000005",
};


const CONVERSATIONS_OF_PAIN = 142;


const CEILING_MS = 60;

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG_PERF}',   's9999-perf',   'S9999 Perf',   'S9999 Perf',   '{}'::jsonb),
      ('${ORG_DEFAULT}', 's9999-padrao', 'S9999 Padrao', 'S9999 Padrao', '{}'::jsonb),
      ('${ORG_ALL}',    's9999-tudo',   'S9999 Tudo',   'S9999 Tudo',   '{"visibility_mode":"all"}'::jsonb),
      ('${ORG_OWN}',    's9999-proprio','S9999 Proprio','S9999 Proprio','{"visibility_mode":"own"}'::jsonb),
      ('${ORG_LIXO}',   's9999-lixo',   'S9999 Lixo',   'S9999 Lixo',   '{"visibility_mode":"lixo"}'::jsonb)
    on conflict (id) do nothing;

    insert into auth.users (id, email) values
      ('${AGENT}',    'agente@s9999.test'),
      ('${OBSERVADOR}','observador@s9999.test'),
      ('${MANAGER}',   'gerente@s9999.test'),
      ('${OWNER}',      'dono@s9999.test'),
      ('${FORASTEIRO}','forasteiro@s9999.test'),
      ('${PLATFORM}','plataforma@s9999.test')
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role)
    select u.uid, o.oid, u.papel
      from (values
        ('${AGENT}'::uuid, 'agent'),
        ('${OBSERVADOR}'::uuid, 'viewer'),
        ('${MANAGER}'::uuid, 'manager'),
        ('${OWNER}'::uuid, 'admin')
      ) as u(uid, papel)
      cross join (values ('${ORG_PERF}'::uuid), ('${ORG_DEFAULT}'::uuid),
                         ('${ORG_ALL}'::uuid), ('${ORG_OWN}'::uuid), ('${ORG_LIXO}'::uuid)) as o(oid)
    on conflict do nothing;

    -- O forasteiro NÃO é membro de organização nenhuma: é o caso que a alínea
    -- "não é membro ⇒ nada" precisa cobrir (nenhuma disjunção pode casar por ele).
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
    values ('${PLATFORM}', '${OWNER}', 'full', false, 'fixture do invariante #3090')
    on conflict (user_id) do nothing;

    insert into public.channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
    values ${Object.entries(SESSIONS)
      .map(([org, session]) => `('${session}', '${org}', '\\x00'::bytea, 's9999-${session.slice(-4)}')`)
      .join(",\n           ")}
    on conflict (id) do nothing;
  `);

  sql(`
    insert into public.contacts (id, organization_id, name)
    select ('99999999-c' || lpad(o.org::text, 3, '0') || '-4000-8000-' || lpad(g.i::text, 12, '0'))::uuid,
           o.organization_id, 'Contato ' || o.org || '-' || g.i
      from (values
        ('${ORG_PERF}'::uuid, 0, ${CONVERSATIONS_OF_PAIN}),
        ('${ORG_DEFAULT}'::uuid, 1, 3),
        ('${ORG_ALL}'::uuid, 2, 3),
        ('${ORG_OWN}'::uuid, 3, 3),
        ('${ORG_LIXO}'::uuid, 4, 3)
      ) as o(organization_id, org, total)
      cross join lateral generate_series(1, o.total) as g(i)
    on conflict (id) do nothing;

    insert into public.conversations (organization_id, contact_id, channel_session_id, assigned_to_user_id)
    select o.organization_id,
           ('99999999-c' || lpad(o.org::text, 3, '0') || '-4000-8000-' || lpad(g.i::text, 12, '0'))::uuid,
           o.channel_session_id,
           case
             when o.org = 0 and g.i % 10 = 0 then null                    -- a fila sem responsável
             when o.org = 0 and g.i % 2 = 0 then '${AGENT}'::uuid        -- 57 do agente
             when o.org = 0 then '${OWNER}'::uuid                          -- 71 do dono
             when g.i = 1 then '${AGENT}'::uuid
             when g.i = 2 then '${OWNER}'::uuid
             else null
           end
      from (values
        ('${ORG_PERF}'::uuid, 0, '${SESSIONS[ORG_PERF]}'::uuid, ${CONVERSATIONS_OF_PAIN}),
        ('${ORG_DEFAULT}'::uuid, 1, '${SESSIONS[ORG_DEFAULT]}'::uuid, 3),
        ('${ORG_ALL}'::uuid, 2, '${SESSIONS[ORG_ALL]}'::uuid, 3),
        ('${ORG_OWN}'::uuid, 3, '${SESSIONS[ORG_OWN]}'::uuid, 3),
        ('${ORG_LIXO}'::uuid, 4, '${SESSIONS[ORG_LIXO]}'::uuid, 3)
      ) as o(organization_id, org, channel_session_id, total)
      cross join lateral generate_series(1, o.total) as g(i);
  `);
});


function visibleByPolicy(userId: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select coalesce(string_agg(id::text, ',' order by id), '-') from public.conversations;
  `)
    .split("\n")
    .pop() as string;
}


function visibleByFunction(userId: string): string {
  return sql(`
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select coalesce(string_agg(id::text, ',' order by id), '-')
      from public.conversations
     where public.fn_can_view_conversation(organization_id, assigned_to_user_id);
  `)
    .split("\n")
    .pop() as string;
}


function countByPolicy(userId: string): number {
  return Number(
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      select count(*) from public.conversations;
    `)
      .split("\n")
      .pop(),
  );
}


function planOfCount(userId: string): { texto: string; execucaoMs: number } {
  const output = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    explain (analyze, format json, costs off) select count(*) from public.conversations;
  `);
  const json = JSON.parse(output.slice(output.indexOf("["))) as Array<Record<string, unknown>>;
  return {
    texto: JSON.stringify(json),
    execucaoMs: Number(json[0]?.["Execution Time"] ?? Number.NaN),
  };
}

describe("#3090 — conversation scope evaluated once, not per line", () => {
  it("policy and fn_can_view_conversation agree on a person-by-person basis", () => {


    for (const user of [AGENT, OBSERVADOR, MANAGER, OWNER, FORASTEIRO, PLATFORM]) {
      const byPolicy = visibleByPolicy(user).split(",");
      const byFunction = visibleByFunction(user).split(",");
      expect([user, byPolicy]).toEqual([user, byFunction]);
    }
  });

  it("Pin the ladder to explicit numbers (owner, member, observer, outsider)", () => {
    expect(countByPolicy(AGENT)).toBe(57 + 14 + 2 + 3 + 1 + 1);
    expect(countByPolicy(OBSERVADOR)).toBe(142 + 12);
    expect(countByPolicy(MANAGER)).toBe(142 + 12);
    expect(countByPolicy(OWNER)).toBe(142 + 12);
    expect(countByPolicy(FORASTEIRO)).toBe(0);
    expect(countByPolicy(PLATFORM)).toBe(154);
  });

  it("plan does not call fn_can_view_conversation per line", () => {
    const { texto: text } = planOfCount(AGENT);

    expect(text).not.toContain("fn_can_view_conversation");

    expect(text).toContain("fn_conversation_scope");
  });

  it("the scope function runs 3 times per query, not 154 (once per conversation)", () => {
    const probe = (shape: "por_consulta" | "por_linha"): { visiveis: number; execucoes: number } => {
      const policy =
        shape === "por_consulta"
          ? `(select public.fn_is_platform_admin())
             or organization_id in (select s.organization_id from public.tmp_sonda_3090_por_consulta() s
                                     where s.org_wide_read)
             or (assigned_to_user_id = auth.uid()
                 and organization_id in (select s.organization_id from public.tmp_sonda_3090_por_consulta() s))
             or (assigned_to_user_id is null
                 and organization_id in (select s.organization_id from public.tmp_sonda_3090_por_consulta() s
                                          where s.sees_unassigned))`
          : `public.tmp_sonda_3090_por_linha(organization_id, assigned_to_user_id)`;

      const output = sql(`
        begin;
        create table public.tmp_sonda_3090 (pid int);
        create function public.tmp_sonda_3090_por_consulta()
        returns table (organization_id uuid, org_wide_read boolean, sees_unassigned boolean)
        language plpgsql volatile security definer set search_path = public as $sonda$
        begin
          insert into public.tmp_sonda_3090 values (pg_backend_pid());
          return query select o.organization_id,
                              public.fn_user_role_in_org(o.organization_id) in ('viewer','manager','admin')
                                or coalesce((select z.settings->>'visibility_mode' from public.organizations z
                                             where z.id = o.organization_id), 'own_and_unassigned') = 'all',
                              coalesce((select z.settings->>'visibility_mode' from public.organizations z
                                        where z.id = o.organization_id), 'own_and_unassigned') = 'own_and_unassigned'
                         from public.fn_user_org_ids() as o(organization_id);
        end $sonda$;
        create function public.tmp_sonda_3090_por_linha(p_org uuid, p_assigned uuid)
        returns boolean language plpgsql volatile security definer set search_path = public as $sonda$
        begin
          insert into public.tmp_sonda_3090 values (pg_backend_pid());
          return true;
        end $sonda$;
        grant execute on function public.tmp_sonda_3090_por_consulta() to authenticated;
        grant execute on function public.tmp_sonda_3090_por_linha(uuid, uuid) to authenticated;
        select set_config('request.jwt.claims', '{"sub":"${AGENT}"}', false);

        drop policy "conversations_select" on public.conversations;
        create policy "conversations_select" on public.conversations for select using (${policy});

        delete from public.tmp_sonda_3090;
        set role authenticated;
        select 'visiveis=' || count(*) from public.conversations;
        reset role;
        select 'execucoes=' || count(*) from public.tmp_sonda_3090;
        rollback;
      `);

      return {
        visiveis: Number(/visiveis=(\d+)/.exec(output)?.[1]),
        execucoes: Number(/execucoes=(\d+)/.exec(output)?.[1]),
      };
    };


    expect(probe("por_consulta")).toEqual({ visiveis: 78, execucoes: 3 });


    expect(probe("por_linha")).toEqual({ visiveis: 154, execucoes: 154 });
  });

  it(`account ${CONVERSATIONS_OF_PAIN} conversations without paying per line (ceiling of ${CEILING_MS} ms)`, () => {
    const times = [0, 1, 2].map(() => planOfCount(AGENT).execucaoMs);
    const melhor = Math.min(...times);
    expect(Number.isFinite(melhor)).toBe(true);
    expect(melhor, `tempos medidos: ${times.join(", ")} ms`).toBeLessThan(CEILING_MS);
  });
});
