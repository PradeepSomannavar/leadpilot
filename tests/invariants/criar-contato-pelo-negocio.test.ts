import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "09112000-0000-4000-8000-000000000001";
const ORG_B = "09112000-0000-4000-8000-000000000002";
const ATTENDANT = "09112000-1111-4000-8000-000000000001";
const READER = "09112000-1111-4000-8000-000000000002";
const ATTENDANT_B = "09112000-1111-4000-8000-000000000003";
const PIPELINEA = "09112000-2222-4000-8000-000000000001";
const STAGEA = "09112000-3333-4000-8000-000000000001";
const DEAL_NEW = "09112000-4444-4000-8000-000000000001";
const NEGOCIODENEIGHBOR = "09112000-4444-4000-8000-000000000002";
const DEAL_PHONE_REPEATED = "09112000-4444-4000-8000-000000000003";
const CONTACTFORJADO = "09112000-5555-4000-8000-000000000001";
const PHONE_REPEATED = "+5541991120001";

function value(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}


function call(user: string, org: string, deal: string, contact: object): string {
  return value(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
    select public.fn_create_contact_for_lead(
      '${org}', '${deal}', '${JSON.stringify(contact)}'::jsonb
    );
  `);
}

function refusal(user: string, org: string, deal: string, contact: object): string {
  try {
    call(user, org, deal, contact);
  } catch (err) {
    return motivoDoErro(err);
  }
  throw new Error("a função deveria ter recusado e não recusou");
}

const contactsOfOrg = (org: string) =>
  Number(value(`select count(*) from public.contacts where organization_id = '${org}'`));
const bondOf = (deal: string) =>
  value(`select coalesce(contact_id::text, 'sem') from public.crm_leads where id = '${deal}'`);

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ATTENDANT}', 'contato-9112-agent-a@invariant.test'),
      ('${READER}',    'contato-9112-viewer-a@invariant.test'),
      ('${ATTENDANT_B}', 'contato-9112-agent-b@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'contato-9112-a', 'Contato 9112 A', 'Contato 9112 A'),
      ('${ORG_B}', 'contato-9112-b', 'Contato 9112 B', 'Contato 9112 B')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ATTENDANT}', '${ORG}', 'agent',  now()),
      ('${READER}',    '${ORG}', 'viewer', now()),
      ('${ATTENDANT_B}', '${ORG_B}', 'agent',  now())
      on conflict do nothing;
    insert into public.crm_pipelines (id, organization_id, name, slug) values
      ('${PIPELINEA}', '${ORG}', 'Funil 9112', 'funil-9112') on conflict do nothing;
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ('${STAGEA}', '${ORG}', '${PIPELINEA}', 'Entrada', 'entrada', 1) on conflict do nothing;
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title) values
      ('${DEAL_NEW}',          '${ORG}', '${PIPELINEA}', '${STAGEA}', 'Novo'),
      ('${NEGOCIODENEIGHBOR}',    '${ORG}', '${PIPELINEA}', '${STAGEA}', 'Vizinho'),
      ('${DEAL_PHONE_REPEATED}', '${ORG}', '${PIPELINEA}', '${STAGEA}', 'Fone repetido')
      on conflict do nothing;
    insert into public.contacts (organization_id, name, phone_number) values
      ('${ORG}', 'Quem já tem o telefone', '${PHONE_REPEATED}') on conflict do nothing;
  `);
});

describe("fn_create_contact_for_lead", () => {
  it("records address and configured fields and links; JSON does not choose organization or id", () => {
    const output = JSON.parse(
      call(ATTENDANT, ORG, DEAL_NEW, {
        id: CONTACTFORJADO,
        organization_id: ORG_B,
        name: "Maria",
        zip_code: "80000-000",
        street: "Rua XV",
        number: "10",
        city: "Curitiba",
        state: "PR",
        source: "manual",
        custom_fields: { preferencia: "Manha" },
      }),
    ) as { id: string; organization_id: string; cpf_available: boolean };

    expect(output.id).not.toBe(CONTACTFORJADO);
    expect(output.organization_id).toBe(ORG);

    expect(output).not.toHaveProperty("cpf_encrypted");
    expect(output).not.toHaveProperty("cpf_hash");
    expect(output.cpf_available).toBe(false);
    expect(bondOf(DEAL_NEW)).toBe(output.id);
    expect(
      value(`select concat_ws('|', organization_id, zip_code, street, number, city, state,
               custom_fields->>'preferencia', created_by_user_id)
             from public.contacts where id = '${output.id}'`),
    ).toBe(`${ORG}|80000-000|Rua XV|10|Curitiba|PR|Manha|${ATTENDANT}`);
  });

  it("business already linked refuses and does not create a second contact", () => {
    const before = contactsOfOrg(ORG);
    expect(refusal(ATTENDANT, ORG, DEAL_NEW, { name: "De novo" })).toContain("already_linked");
    expect(contactsOfOrg(ORG)).toBe(before);
  });

  it("live contact number refuses, and neither the contact nor the bond is half-completed", () => {
    const before = contactsOfOrg(ORG);
    expect(
      refusal(ATTENDANT, ORG, DEAL_PHONE_REPEATED, { name: "Other", phone_number: PHONE_REPEATED }),
    ).toContain("uniq_contacts_org_phone");
    expect(contactsOfOrg(ORG)).toBe(before);
    expect(bondOf(DEAL_PHONE_REPEATED)).toBe("sem");
  });

  it("another company does not reach the deal, from either side", () => {
    const beforeLocal = contactsOfOrg(ORG);
    const beforeB = contactsOfOrg(ORG_B);
    expect(refusal(ATTENDANT_B, ORG, NEGOCIODENEIGHBOR, { name: "Intruso" })).toContain("forbidden");
    expect(refusal(ATTENDANT_B, ORG_B, NEGOCIODENEIGHBOR, { name: "Intruso" })).toContain("not_found");
    expect(contactsOfOrg(ORG)).toBe(beforeLocal);
    expect(contactsOfOrg(ORG_B)).toBe(beforeB);
    expect(bondOf(NEGOCIODENEIGHBOR)).toBe("sem");
  });

  it("viewer does not create", () => {
    expect(refusal(READER, ORG, NEGOCIODENEIGHBOR, { name: "Read" })).toContain("forbidden");
    expect(bondOf(NEGOCIODENEIGHBOR)).toBe("sem");
  });

  it("anon does not have EXECUTE", () => {
    expect(
      value(`select has_function_privilege('anon',
        'public.fn_create_contact_for_lead(uuid, uuid, jsonb)', 'execute')`),
    ).toMatch(/^(f|false)$/);
  });
});
