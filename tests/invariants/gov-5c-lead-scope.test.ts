import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_MANAGER,
  GOV_ORG,
  GOV_PIPELINE,
  GOV_STAGE,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const LEAD = "a5c01111-0000-4000-8000-000000000001";
const LEAD_B = "a5c01111-0000-4000-8000-000000000002";
const LEAD_NULL = "a5c01111-0000-4000-8000-000000000003";


const OWN_ORG = "a5c02222-0000-4000-8000-000000000001";
const OWN_PIPELINE = "a5c02222-0000-4000-8000-000000000002";
const OWN_STAGE = "a5c02222-0000-4000-8000-000000000003";
const OWN_LEAD_NULL = "a5c02222-0000-4000-8000-000000000004";

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id)
      values
        ('${LEAD}',    '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead do agent A', '${GOV_AGENT_A}'),
        ('${LEAD_B}',    '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead do agent B', '${GOV_AGENT_B}'),
        ('${LEAD_NULL}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead sem dono (fila)', null)
      on conflict (id) do nothing;

    -- Org em modo 'own': agent A é membro, 1 lead sem dono. Isola o teste de 'own'
    -- sem tocar no visibility_mode do GOV_ORG (compartilhado com outros arquivos).
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${OWN_ORG}', 'gov-lead-own', 'Gov Lead Own Org', 'Gov Lead Own',
              jsonb_build_object('visibility_mode', 'own'))
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${GOV_AGENT_A}', '${OWN_ORG}', 'agent', now()) on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${OWN_PIPELINE}', '${OWN_ORG}', 'Gov Lead Own', 'gov-lead-own')
      on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${OWN_STAGE}', '${OWN_ORG}', '${OWN_PIPELINE}', 'Novo', 'novo', 1000)
      on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id)
      values ('${OWN_LEAD_NULL}', '${OWN_ORG}', '${OWN_PIPELINE}', '${OWN_STAGE}', 'Lead sem dono (own)', null)
      on conflict (id) do nothing;
  `);
});

describe("eixo 5 — escopo de leads (kanban)", () => {

  it("agent A does NOT see another agent's lead (spec 13 §4 line 220: agent = own)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_leads where id = '${LEAD_B}';`),
    ).toBe(0);
  });

  it("agent A sees the lead itself (positive control)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_leads where id = '${LEAD}';`),
    ).toBe(1);
  });

  it("agent A sees the unowned lead in the default 'own_and_unassigned' (G1-06a)", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_leads where id = '${LEAD_NULL}';`),
    ).toBe(1);
  });

  it("agent A does NOT see the unowned lead when visibility_mode='own'", () => {
    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.crm_leads where id = '${OWN_LEAD_NULL}';`),
    ).toBe(0);
  });

  it("manager sees ALL leads in the org (org-wide read)", () => {
    expect(
      countAs(
        GOV_MANAGER,
        `select count(*) from public.crm_leads
           where id in ('${LEAD}', '${LEAD_B}', '${LEAD_NULL}');`,
      ),
    ).toBe(3);
  });


  it("agent A MOVEs the lead itself (own:write — drag-and-drop does not break)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.crm_leads set position_in_stage = position_in_stage + 1 where id = '${LEAD}'`,
      ),
    ).toBe(1);
  });

  it("agent A DOES NOT move lead from another agent (RLS blocks = 0 rows)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.crm_leads set position_in_stage = position_in_stage + 1 where id = '${LEAD_B}'`,
      ),
    ).toBe(0);
  });

  it("agent MOVEs the unowned lead to 'own_and_unassigned' (pulls the queue)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.crm_leads set position_in_stage = position_in_stage + 1 where id = '${LEAD_NULL}'`,
      ),
    ).toBe(1);
  });

  it("agent A DOES NOT move the unowned lead when visibility_mode='own' (0 rows)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.crm_leads set position_in_stage = position_in_stage + 1 where id = '${OWN_LEAD_NULL}'`,
      ),
    ).toBe(0);
  });

  it("manager MOVE lead from any agent (org-wide write)", () => {
    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.crm_leads set position_in_stage = position_in_stage + 1 where id = '${LEAD_B}'`,
      ),
    ).toBe(1);
  });


  it("agent A CREATES own lead (owner=si) — legitimate creation does not break", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, owner_user_id)
           values ('${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Novo lead do agent A', '${GOV_AGENT_A}')`,
      ),
    ).toBe(1);
  });

  it("agent A DOES NOT create a lead already assigned to another agent (WITH CHECK blocks = 0)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, owner_user_id)
           values ('${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead pro B', '${GOV_AGENT_B}')`,
      ),
    ).toBe(0);
  });

  it("manager CREATES lead assigned to any attendant (org-wide, based on bulk assignment G3-04)", () => {
    expect(
      writeCountAs(
        GOV_MANAGER,
        `insert into public.crm_leads (organization_id, pipeline_id, stage_id, title, owner_user_id)
           values ('${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Lead atribuído pelo manager', '${GOV_AGENT_B}')`,
      ),
    ).toBe(1);
  });
});
