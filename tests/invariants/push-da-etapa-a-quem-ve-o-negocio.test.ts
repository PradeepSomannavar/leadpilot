import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_LEAD,
  GOV_MANAGER,
  GOV_ORG,
  GOV_PIPELINE,
  GOV_STAGE,
  lastLine,
  seedGov,
  sql,
} from "./gov-helpers";

const REPEALED = "3981a0a0-1111-4000-8000-000000000001";
const OTHER_ORG = "3981a0a0-0000-4000-8000-000000000001";
const LEAD_OF_B = "3981a0a0-6666-4000-8000-000000000001";
const LEAD_OF_OTHER_ORG = "3981a0a0-6666-4000-8000-000000000002";
const LEAD_NONEXISTENT = "3981a0a0-6666-4000-8000-0000000000ff";

const SUB = {
  a: "https://push.invariant.test/3981-agente-a",
  b: "https://push.invariant.test/3981-agente-b",
  manager: "https://push.invariant.test/3981-manager",
  revogado: "https://push.invariant.test/3981-revogado",
};

function enrollmentsThatSee(org: string, lead: string): string[] {
  const out = sql(
    `select coalesce(string_agg(endpoint || ':' || ampla, ',' order by endpoint), '')
       from public.fn_push_inscricoes_que_veem_o_negocio('${org}', '${lead}');`,
  );
  const row = lastLine(out);
  return row ? row.split(",") : [];
}


function whoReceives(org: string, lead: string): string[] {
  return enrollmentsThatSee(org, lead).map((l) => l.replace(/:(true|false)$/, ""));
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email) values ('${REPEALED}', 'push-3981-revogado@invariant.test') on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at)
      values ('${REPEALED}', '${GOV_ORG}', 'manager', now(), now()) on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${OTHER_ORG}', 'push-3981-outra', 'Push 3981 Outra Org', 'Push 3981 Outra') on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('3981a0a0-5555-4000-8000-000000000001', '${OTHER_ORG}', 'Outra', 'outra-3981') on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('3981a0a0-5555-4000-8000-000000000002', '${OTHER_ORG}', '3981a0a0-5555-4000-8000-000000000001', 'Novo', 'novo-3981', 1000) on conflict do nothing;
    insert into public.push_subscriptions (organization_id, user_id, endpoint, p256dh, auth) values
      ('${GOV_ORG}', '${GOV_AGENT_A}', '${SUB.a}', 'k', 'a'),
      ('${GOV_ORG}', '${GOV_AGENT_B}', '${SUB.b}', 'k', 'a'),
      ('${GOV_ORG}', '${GOV_MANAGER}', '${SUB.manager}', 'k', 'a'),
      ('${GOV_ORG}', '${REPEALED}', '${SUB.revogado}', 'k', 'a')
    on conflict (endpoint) do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id)
      values ('${LEAD_OF_B}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Negócio do agente B', '${GOV_AGENT_B}')
    on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
      values ('${LEAD_OF_OTHER_ORG}', '${OTHER_ORG}', '3981a0a0-5555-4000-8000-000000000001', '3981a0a0-5555-4000-8000-000000000002', 'Negócio de outra org')
    on conflict do nothing;
  `);
});

describe("stage push: only registrations from those who can see the business", () => {
  it("agent B's business in own_and_unassigned: B is the manager; agent A does not", () => {
    expect(whoReceives(GOV_ORG, LEAD_OF_B).sort()).toEqual([SUB.b, SUB.manager].sort());
  });

  it("`ampla` separates management from those who only see the portfolio — it is he who releases the day's sum", () => {
    expect(enrollmentsThatSee(GOV_ORG, LEAD_OF_B).sort()).toEqual(
      [`${SUB.b}:false`, `${SUB.manager}:true`].sort(),
    );
  });

  it("ownerless business in owned_and_unassigned: the two agents and the manager; bond never revoked", () => {
    expect(whoReceives(GOV_ORG, GOV_LEAD).sort()).toEqual([SUB.a, SUB.b, SUB.manager].sort());
  });

  it("business of ANOTHER organization: no one", () => {
    expect(enrollmentsThatSee(OTHER_ORG, LEAD_OF_B)).toEqual([]);
    expect(enrollmentsThatSee(GOV_ORG, LEAD_OF_OTHER_ORG)).toEqual([]);
  });

  it("non-existent business: nobody", () => {
    expect(enrollmentsThatSee(GOV_ORG, LEAD_NONEXISTENT)).toEqual([]);
  });

  it("returns the caller's claims intact", () => {
    const out = sql(`
      begin;
      select set_config('request.jwt.claims', '{"sub":"${GOV_AGENT_A}"}', true);
      select count(*) from public.fn_push_inscricoes_que_veem_o_negocio('${GOV_ORG}', '${LEAD_OF_B}');
      select current_setting('request.jwt.claims') || '|' || auth.uid()::text;
    `);
    expect(lastLine(out)).toBe(`{"sub":"${GOV_AGENT_A}"}|${GOV_AGENT_A}`);
  });

  it("only the service role executes", () => {
    const out = sql(`
      select string_agg(r, ',' order by r) from unnest(array['anon','authenticated','service_role']) r
       where has_function_privilege(r, 'public.fn_push_inscricoes_que_veem_o_negocio(uuid, uuid)', 'execute');
    `);
    expect(lastLine(out)).toBe("service_role");
  });



  it("in 'own': B's business reaches B and the manager; agent A is left out", () => {
    setModo("own");
    expect(whoReceives(GOV_ORG, LEAD_OF_B).sort()).toEqual([SUB.b, SUB.manager].sort());
  });

  it("in 'all': the two agents and the manager — 'all' mode remains as it was", () => {
    setModo("all");
    expect(whoReceives(GOV_ORG, LEAD_OF_B).sort()).toEqual([SUB.a, SUB.b, SUB.manager].sort());
  });
});

function setModo(modo: "own" | "all"): void {
  sql(`update public.organizations set settings = coalesce(settings, '{}'::jsonb) || '{"visibility_mode":"${modo}"}'
        where id = '${GOV_ORG}';`);
}
