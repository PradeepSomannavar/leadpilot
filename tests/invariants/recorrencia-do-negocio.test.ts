import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql } from "./gov-helpers";

const ORG = "f2f2f2f2-0000-4000-8000-000000000001";
const ORG_B = "f2f2f2f2-0000-4000-8000-000000000002";
const USER = "f2f2f2f2-1111-4000-8000-000000000001";
const USER_B = "f2f2f2f2-1111-4000-8000-000000000002";
const ACCOUNT = "f2f2f2f2-2222-4000-8000-000000000001";
const ACCOUNT_B = "f2f2f2f2-2222-4000-8000-000000000002";
const PIPELINE = "f2f2f2f2-3333-4000-8000-000000000001";
const PIPELINE_B = "f2f2f2f2-3333-4000-8000-000000000002";
const STAGE = "f2f2f2f2-4444-4000-8000-000000000001";
const STAGE_B = "f2f2f2f2-4444-4000-8000-000000000002";
const LEAD = "f2f2f2f2-5555-4000-8000-000000000001";
const LEAD_B = "f2f2f2f2-5555-4000-8000-000000000002";
const MOLD = "f2f2f2f2-6666-4000-8000-000000000001";
const MOLD_B = "f2f2f2f2-6666-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER}', 'recorrencia-negocio-a@invariant.test'),
      ('${USER_B}', 'recorrencia-negocio-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'rec-negocio-a', 'Recorrencia Negocio A', 'Rec Neg A'),
      ('${ORG_B}', 'rec-negocio-b', 'Recorrencia Negocio B', 'Rec Neg B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER}', '${ORG}', 'manager', now()),
      ('${USER_B}', '${ORG_B}', 'manager', now())
      on conflict do nothing;

    insert into public.financial_accounts (id, organization_id, name) values
      ('${ACCOUNT}', '${ORG}', 'Caixa rec A'),
      ('${ACCOUNT_B}', '${ORG_B}', 'Caixa rec B')
      on conflict (id) do nothing;

    insert into public.crm_pipelines (id, organization_id, name, slug) values
      ('${PIPELINE}', '${ORG}', 'Vendas A', 'rec-neg-a'),
      ('${PIPELINE_B}', '${ORG_B}', 'Vendas B', 'rec-neg-b')
      on conflict (id) do nothing;

    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position, is_won) values
      ('${STAGE}', '${ORG}', '${PIPELINE}', 'Ganho A', 'ganho-a', 1000, true),
      ('${STAGE_B}', '${ORG_B}', '${PIPELINE_B}', 'Ganho B', 'ganho-b', 1000, true)
      on conflict (id) do nothing;

    -- O created_at é a origem do day_of_month: dia 5 em UTC.
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, status, created_at,
       recurring_value_cents, recurring_period)
    values
      ('${LEAD}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Negocio A', 'won', '2026-03-05T23:30:00Z', 50000, 'monthly'),
      ('${LEAD_B}', '${ORG_B}', '${PIPELINE_B}', '${STAGE_B}', 'Negocio B', 'won', '2026-03-05T23:30:00Z', 90000, 'monthly')
      on conflict (id) do nothing;

    -- Um molde de cada organização, ligado ao negócio dela (o que o ganho grava).
    insert into public.recurring_entries
      (id, organization_id, crm_lead_id, name, account_id, direction, amount_cents,
       currency, day_of_month, is_active)
    values
      ('${MOLD}', '${ORG}', '${LEAD}', 'Recorrência · Vendas A', '${ACCOUNT}', 'in', 50000, 'BRL', 5, true),
      ('${MOLD_B}', '${ORG_B}', '${LEAD_B}', 'Recorrência · Vendas B', '${ACCOUNT_B}', 'in', 90000, 'BRL', 5, true)
      on conflict (id) do nothing;
  `);
});


function insertMold(
  id: string,
  org: string,
  account: string,
  leadId: string | null,
  active = true,
): string {
  return `
    insert into public.recurring_entries
      (id, organization_id, crm_lead_id, name, account_id, direction, amount_cents,
       currency, day_of_month, is_active)
    values
      ('${id}', '${org}', ${leadId === null ? "null" : `'${leadId}'`}, 'Recorrência · Vendas',
       '${account}', 'in', 50000, 'BRL', 5, ${active});
  `;
}

describe("recurring_entries.crm_lead_id — the source column (9316)", () => {
  it("exists, is nullable and the FK is on delete set null", () => {
    expect(
      sql(`
        select is_nullable from information_schema.columns
         where table_schema = 'public' and table_name = 'recurring_entries'
           and column_name = 'crm_lead_id';
      `),
    ).toBe("YES");


    expect(
      sql(`
        select confdeltype from pg_constraint
         where conrelid = 'public.recurring_entries'::regclass
           and conname = 'recurring_entries_crm_lead_id_fkey';
      `),
    ).toBe("n");
  });

  it("the link index is UNIQUE and PARTIAL (template without business does not enter it)", () => {
    const definition = sql(`
      select indexdef from pg_indexes
       where schemaname = 'public' and indexname = 'recurring_entries_org_lead_uidx';
    `);
    expect(definition).toContain("UNIQUE INDEX");
    expect(definition).toContain("crm_lead_id IS NOT NULL");
  });
});

describe("one template per business — idempotence belongs to the bank", () => {
  it("the second template for the SAME deal is rejected by the unique index", () => {
    expect(() => sql(insertMold("f2f2f2f2-6666-4000-8000-000000000099", ORG, ACCOUNT, LEAD))).toThrow(
      /duplicate key|unique constraint/i,
    );
  });

  it("hand-typed template (no business) may repeat — index is partial", () => {
    expect(() =>
      sql(`
        ${insertMold("f2f2f2f2-6666-4000-8000-000000000011", ORG, ACCOUNT, null)}
        ${insertMold("f2f2f2f2-6666-4000-8000-000000000012", ORG, ACCOUNT, null)}
      `),
    ).not.toThrow();
    expect(
      sql(`
        select count(*) from public.recurring_entries
         where organization_id = '${ORG}' and crm_lead_id is null;
      `),
    ).toBe("2");
  });

  it("each business has ONE mold, and that of the other organization does not collide", () => {


    expect(
      sql(`
        select count(*) from public.recurring_entries
         where crm_lead_id in ('${LEAD}', '${LEAD_B}');
      `),
    ).toBe("2");
    expect(
      sql(`
        select count(*) from public.recurring_entries
         where organization_id = '${ORG_B}' and crm_lead_id = '${LEAD_B}';
      `),
    ).toBe("1");
  });
});

describe("isolation by company — the template from the other organization does not appear or be touched", () => {
  it("The reading of someone from A only sees the mold of A", () => {
    const ofValue = countAs(
      USER,
      `select count(*) from public.recurring_entries where organization_id = '${ORG}';`,
    );
    const ofB = countAs(
      USER,
      `select count(*) from public.recurring_entries where organization_id = '${ORG_B}';`,
    );
    expect(ofValue).toBeGreaterThan(0);
    expect(ofB).toBe(0);
  });

  it("deactivation with A's organization_id does not touch B's template", () => {


    sql(`
      update public.recurring_entries
         set is_active = false, updated_at = now()
       where organization_id = '${ORG}' and crm_lead_id = '${LEAD}' and is_active = true;
    `);

    expect(
      sql(`
        select is_active from public.recurring_entries
         where organization_id = '${ORG}' and crm_lead_id = '${LEAD}';
      `),
    ).toBe("f");

    expect(
      sql(`
        select is_active from public.recurring_entries
         where organization_id = '${ORG_B}' and crm_lead_id = '${LEAD_B}';
      `),
    ).toBe("t");
  });

  it("deleting the business cuts the link and DOES NOT delete the mold (on delete set null)", () => {
    const before = Number(
      sql(`select count(*) from public.recurring_entries where organization_id = '${ORG}';`),
    );

    sql(`delete from public.crm_leads where id = '${LEAD}';`);

    expect(
      sql(`
        select count(*) from public.recurring_entries where organization_id = '${ORG}';
      `),
    ).toBe(String(before));
    expect(
      sql(`
        select count(*) from public.recurring_entries
         where organization_id = '${ORG}' and crm_lead_id = '${LEAD}';
      `),
    ).toBe("0");

    expect(
      sql(`select count(*) from public.recurring_entries where id = '${MOLD}';`),
    ).toBe("1");
  });
});

describe("recurring_entries.ends_on — the end of the contract (9371, doc 312 = A)", () => {
  it("exists, is date and nullable (null = no deadline, like all templates typed by hand)", () => {
    expect(
      sql(`
        select data_type || '|' || is_nullable from information_schema.columns
         where table_schema = 'public' and table_name = 'recurring_entries'
           and column_name = 'ends_on';
      `),
    ).toBe("date|YES");
  });

  it("mold created without informing the end is born without a deadline", () => {
    expect(
      sql(`select coalesce(ends_on::text, 'nulo') from public.recurring_entries where id = '${MOLD_B}';`),
    ).toBe("nulo");
  });
});

describe("the mark of loss: re-gain only reconnects what LOSS disconnected (#4256)", () => {
  const state = () =>
    sql(`select is_active::text || '|' || desativada_pela_perda::text from public.recurring_entries where id = '${MOLD_B}';`);

  it("the loss turns off WITH the mark, and the re-gain turns it back on clearing the mark", () => {
    sql(`update public.recurring_entries set is_active = false, desativada_pela_perda = true where id = '${MOLD_B}';`);
    expect(state()).toBe("false|true");
    sql(`update public.recurring_entries set is_active = true, desativada_pela_perda = false where id = '${MOLD_B}';`);
    expect(state()).toBe("true|false");
  });

  it("changing is_active without sending the brand (the team, in the catalog) resets the brand", () => {
    sql(`update public.recurring_entries set is_active = false, desativada_pela_perda = true where id = '${MOLD_B}';`);

    sql(`update public.recurring_entries set is_active = true where id = '${MOLD_B}';`);
    expect(state()).toBe("true|false");

    sql(`update public.recurring_entries set is_active = false where id = '${MOLD_B}';`);
    expect(state()).toBe("false|false");
    sql(`update public.recurring_entries set is_active = true where id = '${MOLD_B}';`);
    expect(state()).toBe("true|false");
  });

  it("trigger function is neither callable by anon nor authenticated", () => {
    expect(
      sql(`
        select has_function_privilege('anon', 'public.fn_recorrencia_marca_de_perda()', 'execute')::text || '|' ||
               has_function_privilege('authenticated', 'public.fn_recorrencia_marca_de_perda()', 'execute')::text;
      `),
    ).toBe("false|false");
  });
});
