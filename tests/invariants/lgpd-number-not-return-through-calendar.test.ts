import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "9222a000-0000-4000-8000-00000000000a";
const ORG_B = "9222a000-0000-4000-8000-00000000000b";
const MEMBERA = "9222a000-1111-4000-8000-000000000001";
const APAGADO = "9222a000-2222-4000-8000-000000000001";
const NORMAL = "9222a000-2222-4000-8000-000000000002";
const SAME_NUMBER_IN_B = "9222a000-2222-4000-8000-000000000003";
const PHONE = "5519977776666";
const OTHER = "5519966665555";
let VARIANTS: string[] = [];
const withMore = (phone: string) => `'+${phone}'`;

const list = (phones: string[] | null): string => {
  if (phones === null) return "null";
  return `array[${phones.map((t) => `'${t}'`).join(", ")}]::text[]`;
};

function deletedInBatch(org: string, phones: string[] | null): string[] {
  const raw = sql(`select array_to_json(public.fn_titulares_apagados_a_pedido('${org}', ${list(phones)}))::text;`);
  const read = JSON.parse(raw) as string[];
  return [...read].sort();
}

function apagadoUnitario(org: string, phone: string): boolean {
  return sql(`select public.fn_titular_apagado_a_pedido('${org}', '${phone}', null);`) === "t";
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${MEMBERA}', 'lote-lgpd@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'lote-lgpd-a', 'Lote A', 'Lote A'),
      ('${ORG_B}', 'lote-lgpd-b', 'Lote B', 'Lote B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${MEMBERA}', '${ORG}', 'admin', now()) on conflict do nothing;
    insert into public.contacts (id, organization_id, name, phone_number) values
      ('${APAGADO}', '${ORG}', 'Titular Apagado', '+${PHONE}'),
      ('${NORMAL}', '${ORG}', 'Contato Normal', '+${OTHER}'),
      ('${SAME_NUMBER_IN_B}', '${ORG_B}', 'Mesmo número em B', '+${PHONE}')
      on conflict (id) do nothing;
  `);
  VARIANTS = JSON.parse(
    sql(`select array_to_json(public.fn_telefone_variantes('${PHONE}'))::text;`),
  ) as string[];
  sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${APAGADO}', gen_random_uuid());`);
});

describe("the app's calendar and holder deleted on request", () => {
  it("After anonymization, there is no live record left with ANY spelling of the number", () => {

    expect(
      sql(`
        select count(*) from public.contacts
         where organization_id = '${ORG}'
           and phone_number in (${[...VARIANTS.map((v) => `'${v}'`), withMore(PHONE)].join(", ")});
      `),
    ).toBe("0");
    expect(
      sql(`
        select count(*) from public.contact_phones
         where organization_id = '${ORG}'
           and phone_number in (${VARIANTS.map((v) => `'${v}'`).join(", ")});
      `),
    ).toBe("0");


    expect(
      sql(`
        select is_anonymized and phone_number is null
          from public.contacts where id = '${APAGADO}';
      `),
    ).toBe("t");
  });

  it("the lot responds YES to ALL spellings and NO to normal contact", () => {
    expect(deletedInBatch(ORG, [...VARIANTS, OTHER])).toEqual([...VARIANTS].sort());
  });

  it("the batch answer is the SAME as the unitary question, spelling by spelling", () => {
    const consulted = [...VARIANTS, OTHER, "5519955554444"];
    const ofBatch = new Set(deletedInBatch(ORG, consulted));
    for (const phone of consulted) {
      expect(ofBatch.has(phone)).toBe(apagadoUnitario(ORG, phone));
    }
  });

  it("another organization does not inherit the brand, and the lot there comes empty", () => {
    expect(deletedInBatch(ORG_B, [...VARIANTS, OTHER])).toEqual([]);
    expect(apagadoUnitario(ORG_B, PHONE)).toBe(false);
  });

  it("empty or null batch returns empty list, and the response is idempotent", () => {
    expect(deletedInBatch(ORG, [])).toEqual([]);
    expect(deletedInBatch(ORG, null)).toEqual([]);
    expect(deletedInBatch(ORG, [PHONE])).toEqual(deletedInBatch(ORG, [PHONE]));
  });

  it("only the server asks the batch question", () => {
    expect(
      sql(`
        select not has_function_privilege('anon', 'public.fn_titulares_apagados_a_pedido(uuid,text[])', 'EXECUTE')
           and not has_function_privilege('authenticated', 'public.fn_titulares_apagados_a_pedido(uuid,text[])', 'EXECUTE')
           and has_function_privilege('service_role', 'public.fn_titulares_apagados_a_pedido(uuid,text[])', 'EXECUTE');
      `),
    ).toBe("t");
    expect(() =>
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${MEMBERA}"}', false);
        select public.fn_titulares_apagados_a_pedido('${ORG}', array['${PHONE}']::text[]);
      `),
    ).toThrow(/permission denied/);
  });
});
