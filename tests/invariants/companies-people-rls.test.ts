import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  lastLine,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const ORG_B = "b2b00000-0000-4000-8000-00000000000b";
const USER_B = "b2b00000-1111-4000-8000-00000000000b";

const COMPANY = "b2b00000-2222-4000-8000-000000000001";
const PERSON = "b2b00000-3333-4000-8000-000000000001";
const PERSON_B = "b2b00000-3333-4000-8000-00000000000b";
const CONTACT_1 = "b2b00000-4444-4000-8000-000000000001";
const CONTACT_2 = "b2b00000-4444-4000-8000-000000000002";
const BATCH = "b2b00000-5555-4000-8000-000000000001";

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email) values ('${USER_B}', 'b2b-b@invariant.test') on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_B}', 'b2b-inv-b', 'B2B B', 'B2B B') on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${USER_B}', '${ORG_B}', 'manager', now()) on conflict do nothing;

    insert into public.companies (id, organization_id, trade_name, legal_name, normalized_cnpj, cnpj, email)
      values ('${COMPANY}', '${GOV_ORG}', 'Globo', 'Globo LTDA', '55666777000199', '55.666.777/0001-99', 'contato@globo.invariant.test');
    insert into public.people (id, organization_id, full_name, normalized_name, email, notes)
      values ('${PERSON}', '${GOV_ORG}', 'José Decisor', 'jose decisor', 'jose@invariant.test', 'prefere ligação à tarde');
    insert into public.people (id, organization_id, full_name)
      values ('${PERSON_B}', '${ORG_B}', 'Outra Pessoa');
    insert into public.company_people (organization_id, company_id, person_id, job_title, department, is_decision_maker, notes)
      values ('${GOV_ORG}', '${COMPANY}', '${PERSON}', 'Diretor financeiro', 'Financeiro', true, 'assina acima de 10 mil');
    insert into public.contacts (id, organization_id, name, display_name, phone_number, person_id, source) values
      ('${CONTACT_1}', '${GOV_ORG}', 'José', 'José', '+5585999991111', '${PERSON}', 'import_csv'),
      ('${CONTACT_2}', '${GOV_ORG}', 'José', 'José', '+5585988881111', '${PERSON}', 'import_csv');
    insert into public.import_batches (id, organization_id, filename)
      values ('${BATCH}', '${GOV_ORG}', 'clientes.csv');
    insert into public.import_rows (organization_id, batch_id, row_number, raw_data, normalized_data, status, error, contact_id, person_id) values
      ('${GOV_ORG}', '${BATCH}', 2, '{"Pessoa": "José Decisor", "Telefone": "85999991111"}', '{"phone": "85999991111"}', 'success', null, '${CONTACT_1}', '${PERSON}'),
      ('${GOV_ORG}', '${BATCH}', 3, '{"Pessoa": "José Decisor", "Telefone": "85988881111"}', '{"phone": "85988881111"}', 'success', null, '${CONTACT_2}', '${PERSON}'),
      ('${GOV_ORG}', '${BATCH}', 4, '{"Pessoa": "Maria Outra"}', '{}', 'failed', 'Telefone inválido.', null, null);
  `);
});

describe("isolation between organizations", () => {
  it("the five tables and contacts.person_id exist", () => {
    expect(
      lastLine(
        sql(`select count(*) from information_schema.tables where table_schema='public'
               and table_name in ('companies','people','company_people','import_batches','import_rows');`),
      ),
    ).toBe("5");
    expect(
      lastLine(
        sql(`select count(*) from information_schema.columns
               where table_schema='public' and table_name='contacts' and column_name='person_id';`),
      ),
    ).toBe("1");
  });

  it("whoever is from B does not read the company or the person from A; who is from A reads (control)", () => {
    expect(countAs(USER_B, `select count(*) from public.companies where organization_id = '${GOV_ORG}';`)).toBe(0);
    expect(countAs(USER_B, `select count(*) from public.people where organization_id = '${GOV_ORG}';`)).toBe(0);
    expect(countAs(GOV_VIEWER, `select count(*) from public.companies where id = '${COMPANY}';`)).toBe(1);
  });

  it("contact from A does not point to person from B (trigger from the same organization)", () => {
    expect(() =>
      sql(`update public.contacts set person_id = '${PERSON_B}' where id = '${CONTACT_1}';`),
    ).toThrow(/organization_id deve coincidir/);
  });

  it("same CNPJ in the same organization is refused (single partial)", () => {
    expect(() =>
      sql(`insert into public.companies (organization_id, trade_name, normalized_cnpj)
             values ('${GOV_ORG}', 'Globo 2', '55666777000199');`),
    ).toThrow(/companies_org_normalized_cnpj_uidx/);
  });

  it("WhatsApp contact continues to be born without a person", () => {
    expect(
      lastLine(
        sql(`with novo as (
               insert into public.contacts (organization_id, name, display_name, phone_number, source)
               values ('${GOV_ORG}', 'Desconhecido', 'Desconhecido', '+5585111222333', 'whatsapp')
               returning person_id)
             select (person_id is null)::text from novo;`),
      ),
    ).toBe("true");
  });
});

describe("written on paper in the bank (RLS per operation)", () => {


  it("viewer does not create a company or person; agent and manager create", () => {
    const create = (name: string) =>
      `insert into public.companies (organization_id, trade_name) values ('${GOV_ORG}', '${name}')`;
    const createPerson = (name: string) =>
      `insert into public.people (organization_id, full_name, normalized_name) values ('${GOV_ORG}', '${name}', lower('${name}'))`;
    expect(writeCountAs(GOV_VIEWER, create("pelo viewer"))).toBe(0);
    expect(writeCountAs(GOV_AGENT_A, create("pelo agent"))).toBe(1);
    expect(writeCountAs(GOV_MANAGER, create("pelo manager"))).toBe(1);
    expect(writeCountAs(GOV_VIEWER, createPerson("Pelo Viewer"))).toBe(0);
    expect(writeCountAs(GOV_AGENT_A, createPerson("Pelo Agent"))).toBe(1);
  });

  it("agent does not delete company; manager deletes", () => {
    const clear = (name: string) =>
      `delete from public.companies where organization_id = '${GOV_ORG}' and trade_name = '${name}'`;
    expect(writeCountAs(GOV_AGENT_A, clear("pelo agent"))).toBe(0);
    expect(writeCountAs(GOV_MANAGER, clear("pelo agent"))).toBe(1);
  });

  it("viewer does not edit the person; agent edits (route PATCH is agent)", () => {
    const edit = `update public.people set notes = 'editado' where id = '${PERSON}'`;
    expect(writeCountAs(GOV_VIEWER, edit)).toBe(0);
    expect(writeCountAs(GOV_AGENT_A, edit)).toBe(1);
  });

  it("agent does not write to the importer; manager writes", () => {
    const batch = `insert into public.import_batches (organization_id, filename) values ('${GOV_ORG}', 'x.csv')`;
    expect(writeCountAs(GOV_AGENT_A, batch)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, batch)).toBe(1);
  });

  it("B's manager does not create a company in A", () => {
    expect(
      writeCountAs(USER_B, `insert into public.companies (organization_id, trade_name) values ('${GOV_ORG}', 'invasora')`),
    ).toBe(0);
  });
});

describe("LGPD: anonymizing contact includes person, link and spreadsheet", () => {
  beforeAll(() => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${GOV_ORG}', '${CONTACT_1}', gen_random_uuid());`);
  });

  it("the person loses name, email and notes", () => {
    expect(
      lastLine(
        sql(`select full_name || '|' || coalesce(email, '∅') || '|' || coalesce(notes, '∅') || '|' || coalesce(normalized_name, '∅')
               from public.people where id = '${PERSON}';`),
      ),
    ).toBe("Pessoa anonimizada #b2b00000|∅|∅|∅");
  });

  it("the contract loses position, department and notes, and becomes", () => {
    expect(
      lastLine(
        sql(`select coalesce(job_title, '∅') || '|' || coalesce(department, '∅') || '|' || coalesce(notes, '∅') || '|' || is_decision_maker::text
               from public.company_people where person_id = '${PERSON}';`),
      ),
    ).toBe("∅|∅|∅|true");
  });

  it("the contact AND person's spreadsheet lines are reset; someone else's remains", () => {
    const rows = sql(`select row_number || ':' || raw_data::text || ':' || normalized_data::text || ':' || coalesce(error, '∅')
                          from public.import_rows where batch_id = '${BATCH}' order by row_number;`).split("\n");
    expect(rows).toEqual([
      "2:{}:{}:∅",
      "3:{}:{}:∅",
      '4:{"Pessoa": "Maria Outra"}:{}:Telefone inválido.',
    ]);
  });

  it("the person's OTHER phone and company are not touched", () => {
    expect(
      lastLine(sql(`select is_anonymized::text || '|' || phone_number from public.contacts where id = '${CONTACT_2}';`)),
    ).toBe("false|+5585988881111");
    expect(
      lastLine(sql(`select legal_name || '|' || email from public.companies where id = '${COMPANY}';`)),
    ).toBe("Globo LTDA|contato@globo.invariant.test");
  });
});

describe("normalized_cnpj accepts the alphanumeric CNPJ from the IRS (#3495)", () => {
  const insert = (name: string, document: string) =>
    sql(`insert into public.companies (organization_id, trade_name, normalized_cnpj)
           values ('${GOV_ORG}', '${name}', '${document}');`);

  it("accepts the 12 alphanumeric positions in UPPERCASE + the 2 digits", () => {
    expect(() => insert("Alfa", "12ABC34501DE35")).not.toThrow();
    expect(
      lastLine(sql(`select count(*) from public.companies where normalized_cnpj = '12ABC34501DE35';`)),
    ).toBe("1");
  });

  it("refuses the lowercase form: the column keeps the only canonical form", () => {
    expect(() => insert("Alfa minúscula", "12abc34501de35")).toThrow(
      /companies_normalized_cnpj_digits/,
    );
  });

  it("continues to refuse 13 positions — CHECK continues to be about format", () => {
    expect(() => insert("Curta", "12ABC34501DE3")).toThrow(/companies_normalized_cnpj_digits/);
  });
});
