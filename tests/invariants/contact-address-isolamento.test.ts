import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_ORG,
  GOV_VIEWER,
  columnExists,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const ORG_B = "e9de3494-0000-4000-8000-00000000000b";
const USER_B = "e9de3494-1111-4000-8000-00000000000b";

const CONTACT = "e9de3494-3333-4000-8000-0000000000a1";
const CONTACTAWITHOUTENDERECO = "e9de3494-3333-4000-8000-0000000000a2";
const CONTACT_B = "e9de3494-3333-4000-8000-0000000000b1";

const COLUMNS = [
  "zip_code",
  "street",
  "number",
  "complement",
  "district",
  "city",
  "state",
] as const;

function addressOf(id: string): Record<string, string | null> {
  const row = sql(
    `select coalesce(zip_code, '<nulo>') || '|' || coalesce(street, '<nulo>') || '|' || coalesce(number, '<nulo>')
       from public.contacts where id = '${id}';`,
  );
  const [zip, street, number] = row.split("|");
  return { zip_code: zip ?? null, street: street ?? null, number: number ?? null };
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email)
      values ('${USER_B}', 'endereco-b@invariant.test') on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_B}', 'endereco-inv-b', 'Endereço B', 'Endereço B') on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${USER_B}', '${ORG_B}', 'agent', now()) on conflict do nothing;

    insert into public.contacts (id, organization_id, name, display_name, zip_code, street, number, complement, district, city, state)
      values ('${CONTACT}', '${GOV_ORG}', 'Ana Souza', 'Ana Souza', '80000-000', 'Rua XV de Novembro', '120', 'apto 42', 'Centro', 'Curitiba', 'PR')
      on conflict (id) do nothing;
    -- Pessoa física sem CEP: cadastro válido, endereço todo nulo.
    insert into public.contacts (id, organization_id, name, display_name)
      values ('${CONTACTAWITHOUTENDERECO}', '${GOV_ORG}', 'Sem Endereço', 'Sem Endereço')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name, display_name, zip_code, street, city, state)
      values ('${CONTACT_B}', '${ORG_B}', 'Cliente da B', 'Cliente da B', '01001-000', 'Praça da Sé', 'São Paulo', 'SP')
      on conflict (id) do nothing;
  `);
});

afterAll(() => {


  sql(`
    delete from public.contacts where id in ('${CONTACT}', '${CONTACTAWITHOUTENDERECO}', '${CONTACT_B}');
  `);
});

describe("schema", () => {
  it("the seven address columns exist in contacts", () => {
    for (const column of COLUMNS) {
      expect({ coluna: column, existe: columnExists("contacts", column) }).toEqual({
        coluna: column,
        existe: true,
      });
    }
  });
});

describe("isolation by organization", () => {
  it("the agent of the owner organization reads the address (positive control)", () => {
    expect(
      countAs(
        GOV_AGENT_A,
        `select count(*) from public.contacts
          where id = '${CONTACT}'
            and organization_id = '${GOV_ORG}'
            and street = 'Rua XV de Novembro'
            and zip_code = '80000-000';`,
      ),
    ).toBe(1);
  });

  it("the agent of the owner organization changes the address (positive control)", () => {
    expect(
      writeCountAs(
        GOV_AGENT_A,
        `update public.contacts set number = '121' where id = '${CONTACT}'`,
      ),
    ).toBe(1);
    expect(addressOf(CONTACT).number).toBe("121");
  });

  it("another organization does not see the address of another's line", () => {
    expect(countAs(USER_B, `select count(*) from public.contacts where id = '${CONTACT}';`)).toBe(
      0,
    );

    expect(
      countAs(
        USER_B,
        `select count(*) from public.contacts
          where organization_id = '${GOV_ORG}' and zip_code is not null;`,
      ),
    ).toBe(0);
  });

  it("another organization does not change someone else's address", () => {
    const rows = writeCountAs(
      USER_B,
      `update public.contacts
          set street = 'Rua Invasora', zip_code = '99999-999'
        where id = '${CONTACT}'`,
    );

    expect(rows).toBe(0);
    const current = addressOf(CONTACT);
    expect(current.street).toBe("Rua XV de Novembro");
    expect(current.zip_code).toBe("80000-000");
  });

  it("the address of each organization does not appear when reading the other", () => {

    expect(
      countAs(
        GOV_AGENT_A,
        `select count(*) from public.contacts where id = '${CONTACT_B}' and zip_code is not null;`,
      ),
    ).toBe(0);
    expect(
      countAs(
        USER_B,
        `select count(*) from public.contacts
          where id = '${CONTACT}' and street is not null;`,
      ),
    ).toBe(0);
  });

  it("contact without address is a valid line — all seven fields are null", () => {
    expect(
      countAs(
        GOV_VIEWER,
        `select count(*) from public.contacts
          where id = '${CONTACTAWITHOUTENDERECO}'
            and zip_code is null and street is null and number is null
            and complement is null and district is null and city is null and state is null;`,
      ),
    ).toBe(1);
  });
});
