import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG_OWN = "9e5c0001-0000-4000-8000-000000000000";
const ORGQUEUE = "9e5c0002-0000-4000-8000-000000000000";
const ORG_ALHEIA = "9e5c0003-0000-4000-8000-000000000000";
const ORG_DEFAULT = "9e5c0004-0000-4000-8000-000000000000";

const PLATFORM = "9e5c1000-0000-4000-8000-000000000001";
const ADMIN = "9e5c1000-0000-4000-8000-000000000002";
const AGENT_OWN = "9e5c1000-0000-4000-8000-000000000003";
const AGENTEQUEUE = "9e5c1000-0000-4000-8000-000000000004";
const REPEALED = "9e5c1000-0000-4000-8000-000000000005";
const FORASTEIRO = "9e5c1000-0000-4000-8000-000000000006";
const OTHER = "9e5c1000-0000-4000-8000-000000000007";

type Lead = { id: string; org: string; owner: string | null };

const ORGS = [
  { id: ORG_OWN, settings: `'{"visibility_mode":"own"}'::jsonb` },
  { id: ORGQUEUE, settings: `'{"visibility_mode":"own_and_unassigned"}'::jsonb` },
  { id: ORG_ALHEIA, settings: `'{"visibility_mode":"own"}'::jsonb` },
  { id: ORG_DEFAULT, settings: `'{}'::jsonb` },
] as const;


function idLead(org: string, ordinal: number): string {
  return `${org.slice(0, 8)}-0000-4000-8000-${String(ordinal).padStart(12, "0")}`;
}

const LEADS: Lead[] = [
  { id: idLead(ORG_OWN, 1), org: ORG_OWN, owner: AGENT_OWN },
  { id: idLead(ORG_OWN, 2), org: ORG_OWN, owner: null },
  { id: idLead(ORG_OWN, 3), org: ORG_OWN, owner: OTHER },
  { id: idLead(ORGQUEUE, 1), org: ORGQUEUE, owner: AGENTEQUEUE },
  { id: idLead(ORGQUEUE, 2), org: ORGQUEUE, owner: null },
  { id: idLead(ORGQUEUE, 3), org: ORGQUEUE, owner: OTHER },
  { id: idLead(ORG_ALHEIA, 1), org: ORG_ALHEIA, owner: FORASTEIRO },
  { id: idLead(ORG_ALHEIA, 2), org: ORG_ALHEIA, owner: null },
  { id: idLead(ORG_ALHEIA, 3), org: ORG_ALHEIA, owner: OTHER },
  { id: idLead(ORG_DEFAULT, 1), org: ORG_DEFAULT, owner: null },
  { id: idLead(ORG_DEFAULT, 2), org: ORG_DEFAULT, owner: OTHER },
];

const FILHAS = [
  "crm_lead_activities",
  "crm_lead_links",
  "email_cadence_enrollments",
  "email_cadence_events",
] as const;

const POLICIES = [
  "crm_leads_select",
  "crm_lead_activities_select",
  "crm_lead_links_select",
  "email_cadence_enrollments_select",
  "email_cadence_events_select",
] as const;

function list(output: string): string[] {
  const last = output.split("\n").pop() ?? "-";
  return last === "-" ? [] : last.split(",").sort();
}

beforeAll(() => {
  const orgs = ORGS.map(
    (o, i) =>
      `('${o.id}', 's9e5c-${i + 1}', 'S9e5c Org ${i + 1}', 'S9e5c Org ${i + 1}', ${o.settings})`,
  ).join(",\n      ");

  const users = [PLATFORM, ADMIN, AGENT_OWN, AGENTEQUEUE, REPEALED, FORASTEIRO, OTHER]
    .map((u, i) => `('${u}', 'pessoa${i + 1}@s9e5c.test')`)
    .join(",\n      ");



  const links = [
    `('${ADMIN}', '${ORG_OWN}', 'admin', now())`,
    `('${AGENT_OWN}', '${ORG_OWN}', 'agent', now())`,
    `('${AGENTEQUEUE}', '${ORGQUEUE}', 'agent', now())`,
    `('${FORASTEIRO}', '${ORG_ALHEIA}', 'agent', now())`,
    `('${OTHER}', '${ORG_OWN}', 'agent', now())`,
    `('${OTHER}', '${ORGQUEUE}', 'agent', now())`,
    `('${OTHER}', '${ORG_ALHEIA}', 'agent', now())`,
    `('${OTHER}', '${ORG_DEFAULT}', 'agent', now())`,
  ].join(",\n        ");

  const pipelines = ORGS.map(
    (o, i) =>
      `('9e5c200${i + 1}-0000-4000-8000-000000000001', '${o.id}', 'Funil ${i + 1}', 'funil-${i + 1}')`,
  ).join(",\n      ");
  const stages = ORGS.map(
    (o, i) =>
      `('9e5c300${i + 1}-0000-4000-8000-000000000001', '${o.id}', '9e5c200${i + 1}-0000-4000-8000-000000000001', 'Novo', 'novo', 1000)`,
  ).join(",\n      ");
  const contacts = ORGS.map(
    (o, i) => `('9e5c400${i + 1}-0000-4000-8000-000000000001', '${o.id}', 'Contato ${i + 1}')`,
  ).join(",\n      ");
  const cadences = ORGS.map(
    (o, i) => `('9e5c500${i + 1}-0000-4000-8000-000000000001', '${o.id}', 'Cadencia ${i + 1}')`,
  ).join(",\n      ");

  const indexOrg = (org: string) => ORGS.findIndex((o) => o.id === org);
  const pipelineOf = (org: string) => `9e5c200${indexOrg(org) + 1}-0000-4000-8000-000000000001`;
  const stageOf = (org: string) => `9e5c300${indexOrg(org) + 1}-0000-4000-8000-000000000001`;
  const contactOf = (org: string) => `9e5c400${indexOrg(org) + 1}-0000-4000-8000-000000000001`;
  const cadenceOf = (org: string) => `9e5c500${indexOrg(org) + 1}-0000-4000-8000-000000000001`;

  const leads = LEADS.map(
    (l) =>
      `('${l.id}', '${l.org}', '${pipelineOf(l.org)}', '${stageOf(l.org)}', 'Negocio ${l.id.slice(-2)}', ${l.owner ? `'${l.owner}'` : "null"})`,
  ).join(",\n      ");

  const activity = (l: Lead) =>
    `('${l.id.slice(0, 8)}-a000-4000-8000-${l.id.slice(-12)}', '${l.org}', '${l.id}', 'invariant', 'note', '{}'::jsonb)`;
  const link = (l: Lead) =>
    `('${l.id.slice(0, 8)}-b000-4000-8000-${l.id.slice(-12)}', '${l.org}', '${l.id}', 'external', '9e5c9000-0000-4000-8000-000000000001', 'reference')`;
  const enrollment = (l: Lead) =>
    `('${l.id.slice(0, 8)}-c000-4000-8000-${l.id.slice(-12)}', '${l.org}', '${cadenceOf(l.org)}', '${l.id}', '${contactOf(l.org)}')`;
  const event = (l: Lead) =>
    `('${l.id.slice(0, 8)}-d000-4000-8000-${l.id.slice(-12)}', '${l.org}', '${cadenceOf(l.org)}', '${l.id.slice(0, 8)}-c000-4000-8000-${l.id.slice(-12)}', '${l.id}', 'inscrito')`;

  sql(`
    -- Módulo OPCIONAL de cadências: as tabelas só nascem no provisionador.
    select public.fn_cadencias_provisionar();

    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ${orgs}
    on conflict (id) do nothing;

    insert into auth.users (id, email) values
      ${users}
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ${links}
    on conflict do nothing;

    -- O papel nulo da escada: vínculo revogado. fn_user_role_in_org devolve
    -- null, fn_user_org_ids não devolve a organização, e a régua antiga diz
    -- 'não é membro ⇒ nada' mesmo para o negócio atribuído a ele.
    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at)
      values ('${REPEALED}', '${ORG_OWN}', 'agent', now(), now())
    on conflict do nothing;

    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
      values ('${PLATFORM}', '${ADMIN}', 'full', false, 'fixture do invariante #4323')
    on conflict (user_id) do nothing;

    insert into public.crm_pipelines (id, organization_id, name, slug) values
      ${pipelines}
    on conflict (id) do nothing;

    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ${stages}
    on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, display_name) values
      ${contacts}
    on conflict (id) do nothing;

    insert into public.email_cadences (id, organization_id, name) values
      ${cadences}
    on conflict (id) do nothing;

    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id) values
      ${leads}
    on conflict (id) do nothing;

    insert into public.crm_lead_activities (id, organization_id, lead_id, source_module, type, payload) values
      ${LEADS.map(activity).join(",\n      ")}
    on conflict (id) do nothing;

    insert into public.crm_lead_links (id, organization_id, lead_id, target_kind, target_id, link_kind) values
      ${LEADS.map(link).join(",\n      ")}
    on conflict (id) do nothing;

    insert into public.email_cadence_enrollments (id, organization_id, cadence_id, lead_id, contact_id) values
      ${LEADS.map(enrollment).join(",\n      ")}
    on conflict (id) do nothing;

    insert into public.email_cadence_events (id, organization_id, cadence_id, enrollment_id, lead_id, tipo) values
      ${LEADS.map(event).join(",\n      ")}
    on conflict (id) do nothing;
  `);
});


function dealByPolicy(userId: string): string[] {
  return list(
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      select coalesce(string_agg(id::text, ',' order by id), '-') from public.crm_leads;
    `),
  );
}

function dealByRuleOld(userId: string): string[] {
  return list(
    sql(`
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      select coalesce(string_agg(id::text, ',' order by id), '-')
        from public.crm_leads
       where public.fn_can_view_lead(organization_id, owner_user_id);
    `),
  );
}


function childrenByPolicy(userId: string): Record<string, string[]> {
  const output = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select 'crm_lead_activities=' || coalesce(string_agg(lead_id::text, ',' order by lead_id), '-')
      from public.crm_lead_activities;
    select 'crm_lead_links=' || coalesce(string_agg(lead_id::text, ',' order by lead_id), '-')
      from public.crm_lead_links;
    select 'email_cadence_enrollments=' || coalesce(string_agg(lead_id::text, ',' order by lead_id), '-')
      from public.email_cadence_enrollments;
    select 'email_cadence_events=' || coalesce(string_agg(lead_id::text, ',' order by lead_id), '-')
      from public.email_cadence_events;
  `);
  const result: Record<string, string[]> = {};
  for (const row of output.split("\n")) {
    const [table, values] = row.split("=");
    if (!table || values === undefined) continue;
    result[table] = values === "-" ? [] : values.split(",").sort();
  }
  return result;
}

const COMBINATIONS: Array<{ nome: string; userId: string; esperado: number }> = [
  { nome: "platform admin", userId: PLATFORM, esperado: 11 },
  { nome: "admin da organização", userId: ADMIN, esperado: 3 },
  { nome: "agent em visibility_mode = own", userId: AGENT_OWN, esperado: 1 },
  { nome: "agent em visibility_mode = own_and_unassigned", userId: AGENTEQUEUE, esperado: 2 },
  { nome: "membro com vínculo revogado (papel nulo)", userId: REPEALED, esperado: 0 },
  { nome: "organização alheia", userId: FORASTEIRO, esperado: 1 },
];

describe("#4323 — deal read scope evaluated once, not per line", () => {
  it("the two formulations agree line by line in the six combinations", () => {
    for (const { nome: name, userId } of COMBINATIONS) {
      expect({ nome: name, linhas: dealByPolicy(userId) }).toEqual({
        nome: name,
        linhas: dealByRuleOld(userId),
      });
    }
  });

  it("pin the ladder in explicit numbers", () => {
    for (const { nome: name, userId, esperado: expected } of COMBINATIONS) {
      expect({ nome: name, total: dealByPolicy(userId).length }).toEqual({ nome: name, total: expected });
    }
  });

  it("platform and admin see the entire organization, and only it", () => {
    expect(dealByPolicy(ADMIN)).toEqual(
      LEADS.filter((l) => l.org === ORG_OWN)
        .map((l) => l.id)
        .sort(),
    );
    expect(dealByPolicy(PLATFORM)).toHaveLength(LEADS.length);
  });

  it("another organization is invisible: the owner of a lead in another organization does not leak", () => {


    for (const lead of dealByPolicy(AGENT_OWN)) {
      expect(LEADS.find((l) => l.id === lead)?.org).toBe(ORG_OWN);
    }


    expect(dealByPolicy(REPEALED)).toEqual([]);
  });

  it("the four daughters follow the SAME set of the parent business", () => {
    for (const { nome: name, userId } of COMBINATIONS) {
      const visible = dealByPolicy(userId);
      const filhas = childrenByPolicy(userId);
      for (const table of FILHAS) {
        expect({ nome: name, tabela: table, leads: filhas[table] }).toEqual({ nome: name, tabela: table, leads: visible });
      }
    }
  });

  it("the new policy does not reference fn_can_view_lead (textual gate)", () => {
    for (const policy of POLICIES) {
      const which = sql(`
        select coalesce(qual, '')
          from pg_policies
         where schemaname = 'public' and policyname = '${policy}';
      `);
      expect({ policy, tem: which.includes("fn_can_view_lead") }).toEqual({ policy, tem: false });
      expect({ policy, usa: which.includes("fn_lead_scope") }).toEqual({ policy, usa: true });
    }
  });

  it("the counting plan does not call the function per line", () => {
    const output = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${AGENT_OWN}"}', false);
      explain (analyze, format json, costs off) select count(*) from public.crm_leads;
    `);
    const plan = output.slice(output.indexOf("["));
    expect(plan).not.toContain("fn_can_view_lead");
    expect(plan).toContain("fn_lead_scope");
  });

  it("fn_can_view_lead continues with the same contract and the same grants", () => {
    const grants = sql(`
      select has_function_privilege('authenticated', 'public.fn_can_view_lead(uuid,uuid)', 'EXECUTE')::text
             || '|' ||
             has_function_privilege('service_role', 'public.fn_can_view_lead(uuid,uuid)', 'EXECUTE')::text
             || '|' ||
             (select count(*) from aclexplode(p.proacl) a where a.grantee = 0)::text
        from pg_proc p
       where p.oid = 'public.fn_can_view_lead(uuid,uuid)'::regprocedure;
    `);
    expect(grants.split("\n").pop()).toBe("true|true|0");


    const contract = sql(`
      select p.provolatile::text || '|' || p.prosecdef::text || '|' ||
             pg_get_function_identity_arguments(p.oid)
        from pg_proc p
       where p.oid = 'public.fn_can_view_lead(uuid,uuid)'::regprocedure;
    `);
    expect(contract.split("\n").pop()).toBe("s|true|p_org uuid, p_owner_user_id uuid");
  });
});
