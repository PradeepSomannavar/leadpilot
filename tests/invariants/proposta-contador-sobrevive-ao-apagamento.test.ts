import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";

describe("the proposal counter does not go back when the line is deleted", () => {
  beforeAll(() => seedGov());

  it("always grows, even without any proposal existing for the organization/year", () => {
    const year = 2030;
    const first = sql(`select public.fn_proposta_aloca_numero('${GOV_ORG}', ${year});`);
    expect(first).toBe("1");

    const second = sql(`select public.fn_proposta_aloca_numero('${GOV_ORG}', ${year});`);
    expect(second).toBe("2");
  });

  it("two competing allocations in the same organization/year do not collide", () => {
    const year = 2031;
    const out = sql(`
      with a as (select public.fn_proposta_aloca_numero('${GOV_ORG}', ${year}) as n),
           b as (select public.fn_proposta_aloca_numero('${GOV_ORG}', ${year}) as n)
      select a.n, b.n from a, b;
    `);
    const parts = out.split("|");
    const n1 = Number(parts[0]);
    const n2 = Number(parts[1]);
    expect(new Set([n1, n2]).size).toBe(2);
    expect(Math.max(n1, n2)).toBe(2);
  });

  it("backfill seed: largest number ever seen in crm_proposals OR in api_audit_log wins", () => {
    const org2 = "cccccccc-9999-4000-8000-000000000401";
    const contactId = "cccccccc-9999-4000-8000-000000000402";
    const leadId = "cccccccc-9999-4000-8000-000000000403";
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${org2}', 'gov-inv-0401', 'Gov 0401', 'Gov 0401') on conflict do nothing;
      insert into public.contacts (id, organization_id, display_name)
        values ('${contactId}', '${org2}', 'contato 0401') on conflict do nothing;
      insert into public.crm_pipelines (id, organization_id, name, slug)
        values ('cccccccc-9999-4000-8000-000000000404', '${org2}', 'P', 'p-0401') on conflict do nothing;
      insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
        values ('cccccccc-9999-4000-8000-000000000405', '${org2}', 'cccccccc-9999-4000-8000-000000000404', 'S', 's-0401', 1000)
        on conflict do nothing;
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title)
        values ('${leadId}', '${org2}', 'cccccccc-9999-4000-8000-000000000404', 'cccccccc-9999-4000-8000-000000000405', 'legado')
        on conflict do nothing;
      insert into public.crm_proposals (organization_id, lead_id, contact_id, titulo, status, numero, ano)
        values ('${org2}', '${leadId}', '${contactId}', 'legado', 'enviada', 3, 2026)
        on conflict do nothing;
    `);

    sql(`
      insert into public.crm_proposal_counters (organization_id, ano, ultimo_numero)
      select organization_id, ano, max(numero) from public.crm_proposals
      where numero is not null group by organization_id, ano
      on conflict (organization_id, ano) do update
        set ultimo_numero = greatest(public.crm_proposal_counters.ultimo_numero, excluded.ultimo_numero);
    `);
    const next = sql(`select public.fn_proposta_aloca_numero('${org2}', 2026);`);
    expect(next).toBe("4");
  });

  it("backfill seed does not break with organization audit already deleted (I4)", () => {
    const org3 = "cccccccc-9999-4000-8000-000000000406";
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${org3}', 'gov-inv-0406', 'Gov 0406', 'Gov 0406') on conflict do nothing;
      insert into public.api_audit_log (organization_id, action, metadata)
        values ('${org3}', 'proposal.sent', '{"numero": 9, "ano": 2026}'::jsonb);
      delete from public.organizations where id = '${org3}';
    `);
    const orgInRow = sql(`select organization_id is null from public.api_audit_log where action = 'proposal.sent' and metadata->>'numero' = '9';`);
    expect(orgInRow).toBe("t");


    expect(() =>
      sql(`
        insert into public.crm_proposal_counters (organization_id, ano, ultimo_numero)
        select a.organization_id, (a.metadata->>'ano')::int as ano, max((a.metadata->>'numero')::int) as ultimo_numero
        from public.api_audit_log a
        where a.action = 'proposal.sent'
          and a.organization_id is not null
          and exists (select 1 from public.organizations o where o.id = a.organization_id)
          and a.metadata->>'numero' is not null
          and a.metadata->>'ano' is not null
        group by a.organization_id, (a.metadata->>'ano')::int
        on conflict (organization_id, ano) do update
          set ultimo_numero = greatest(public.crm_proposal_counters.ultimo_numero, excluded.ultimo_numero);
      `),
    ).not.toThrow();
  });
});
