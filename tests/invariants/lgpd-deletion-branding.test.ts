import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "0741a000-0000-4000-8000-00000000000a";
const ORG_B = "0741a000-0000-4000-8000-00000000000b";
const MEMBERA = "0741a000-1111-4000-8000-000000000001";
const APAGADO = "0741a000-2222-4000-8000-000000000001";
const WITHOUTTELEFONE = "0741a000-2222-4000-8000-000000000002";
const SAME_NUMBER_IN_B = "0741a000-2222-4000-8000-000000000003";
const PHONE = "+5511987654321";

const ORG_C = "0741a000-0000-4000-8000-00000000000c";
const ORG_D = "0741a000-0000-4000-8000-00000000000d";
const WITH_EXTRAS = "0741a000-2222-4000-8000-000000000004";
const ONLY_WITH_EXTRA = "0741a000-2222-4000-8000-000000000005";
const SAME_EXTRA_IN_D = "0741a000-2222-4000-8000-000000000006";
const EXTRA_REPEATS_MAIN = "0741a000-2222-4000-8000-000000000007";
const EXTRA = "+5521987651234";
const EXTRA_FIXED = "+551133334444";
const EXTRAWITHOUTPRINCIPAL = "+5531987650000";

function apagado(org: string, phone: string | null, lid: string | null): string {
  const t = phone === null ? "null" : `'${phone}'`;
  const l = lid === null ? "null" : `'${lid}'`;
  return sql(`select public.fn_titular_apagado_a_pedido('${org}', ${t}, ${l});`);
}

function brandsOf(org: string): string {
  return sql(`select count(*) from public.lgpd_marcas_de_apagamento where organization_id = '${org}';`);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${MEMBERA}', 'marca-apagamento@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'marca-apagamento-a', 'Marca A', 'Marca A'),
      ('${ORG_B}', 'marca-apagamento-b', 'Marca B', 'Marca B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${MEMBERA}', '${ORG}', 'admin', now()) on conflict do nothing;
    insert into public.contacts (id, organization_id, name, phone_number, source_metadata) values
      ('${APAGADO}', '${ORG}', 'Maria Apagada', '${PHONE}', '{"waha_lid":"998877@lid"}'),
      ('${WITHOUTTELEFONE}', '${ORG}', 'Sem Telefone', null, '{}'),
      ('${SAME_NUMBER_IN_B}', '${ORG_B}', 'Maria em B', '${PHONE}', '{}')
      on conflict (id) do nothing;
  `);
  for (const contact of [APAGADO, WITHOUTTELEFONE]) {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${contact}', gen_random_uuid());`);
  }
});

describe("mark of those who were erased upon request", () => {
  it("anonymization leaves ONE mark, and it does not keep the number or the handle clear", () => {
    expect(sql(`select phone_number is null and is_anonymized from public.contacts where id = '${APAGADO}';`)).toBe("t");
    expect(brandsOf(ORG)).toBe("1");
    expect(
      sql(`
        select bool_and(
                 position(convert_to('11987654321', 'UTF8') in coalesce(marca_telefone, ''::bytea)) = 0
             and position(convert_to('998877', 'UTF8') in coalesce(marca_lid, ''::bytea)) = 0
             and marca_telefone is not null and marca_lid is not null)
          from public.lgpd_marcas_de_apagamento where organization_id = '${ORG}';
      `),
    ).toBe("t");
  });

  it("contact without a phone and without a lid does not leave an empty mark", () => {
    expect(sql(`select is_anonymized from public.contacts where id = '${WITHOUTTELEFONE}';`)).toBe("t");
    expect(brandsOf(ORG)).toBe("1");
  });

  it("anonymizing again does not duplicate the brand", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${APAGADO}', gen_random_uuid());`);
    expect(brandsOf(ORG)).toBe("1");
  });

  it("answers yes to the number, to the spelling without the ninth digit and to the lid", () => {
    expect(apagado(ORG, PHONE, null)).toBe("t");
    expect(apagado(ORG, "551187654321", null)).toBe("t");
    expect(apagado(ORG, "5511987654321@c.us", null)).toBe("t");
    expect(apagado(ORG, null, "998877@lid")).toBe("t");
    expect(apagado(ORG, null, "998877")).toBe("t");
  });

  it("responds no to another number, another lid, nothing, and to the same person in another company", () => {
    expect(apagado(ORG, "+5511987654322", null)).toBe("f");
    expect(apagado(ORG, null, "998878@lid")).toBe("f");
    expect(apagado(ORG, null, null)).toBe("f");
    expect(apagado(ORG, "", "")).toBe("f");
    expect(apagado(ORG_B, PHONE, "998877@lid")).toBe("f");
    expect(brandsOf(ORG_B)).toBe("0");
  });

  it("only the server reads the tag and asks the question", () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'public.lgpd_marcas_de_apagamento'::regclass;`)).toBe("t");
    expect(
      sql(`
        select bool_and(not has_table_privilege(r, 'public.lgpd_marcas_de_apagamento', o))
          from unnest(array['anon', 'authenticated']) r
         cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) o;
      `),
    ).toBe("t");
    expect(
      sql(`
        select not has_function_privilege('anon', 'public.fn_titular_apagado_a_pedido(uuid,text,text)', 'EXECUTE')
           and not has_function_privilege('authenticated', 'public.fn_titular_apagado_a_pedido(uuid,text,text)', 'EXECUTE')
           and has_function_privilege('service_role', 'public.fn_titular_apagado_a_pedido(uuid,text,text)', 'EXECUTE')
           and not has_function_privilege('authenticated', 'public.fn_lgpd_guardar_marca_de_apagamento()', 'EXECUTE');
      `),
    ).toBe("t");

    expect(() =>
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${MEMBERA}"}', false);
        select count(*) from public.lgpd_marcas_de_apagamento;
      `),
    ).toThrow(/permission denied/);
  });
});

describe("the brand covers all phones on the plug (migration 9241)", () => {
  beforeAll(() => {
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG_C}', 'marca-apagamento-c', 'Marca C', 'Marca C'),
        ('${ORG_D}', 'marca-apagamento-d', 'Marca D', 'Marca D')
        on conflict (id) do nothing;
      insert into public.contacts (id, organization_id, name, phone_number, source_metadata) values
        ('${WITH_EXTRAS}', '${ORG_C}', 'Ana Tres Numeros', '+5511976543210', '{"waha_lid":"112233@lid"}'),
        ('${ONLY_WITH_EXTRA}', '${ORG_C}', 'Sem Principal', null, '{}'),
        ('${SAME_EXTRA_IN_D}', '${ORG_D}', 'Ana em D', '+5511900001111', '{}')
        on conflict (id) do nothing;
      insert into public.contact_phones (organization_id, contact_id, phone_number, tipo, wa_lid) values
        ('${ORG_C}', '${WITH_EXTRAS}', '${EXTRA}', 'celular', '445566@lid'),
        ('${ORG_C}', '${WITH_EXTRAS}', '${EXTRA_FIXED}', 'fixo', null),
        ('${ORG_C}', '${ONLY_WITH_EXTRA}', '${EXTRAWITHOUTPRINCIPAL}', 'celular', null),
        ('${ORG_D}', '${SAME_EXTRA_IN_D}', '${EXTRA}', 'celular', '445566@lid')
        on conflict do nothing;
    `);
    for (const contact of [WITH_EXTRAS, ONLY_WITH_EXTRA]) {
      sql(`select public.fn_lgpd_cascade_redact_contact('${ORG_C}', '${contact}', gen_random_uuid());`);
    }
  });

  it("a brand over the phone, with its own salt, and the extras come out of the form", () => {
    expect(
      sql(`select count(*) from public.contact_phones where contact_id in ('${WITH_EXTRAS}', '${ONLY_WITH_EXTRA}');`),
    ).toBe("0");
    expect(brandsOf(ORG_C)).toBe("4");
    expect(
      sql(`
        select count(distinct sal) = 4
           and count(marca_telefone) = 4
           and count(marca_lid) = 2
          from public.lgpd_marcas_de_apagamento where organization_id = '${ORG_C}';
      `),
    ).toBe("t");
  });

  it("no brand keeps the phone or extra cover in clear", () => {
    expect(
      sql(`
        select bool_and(
                 position(convert_to('21987651234', 'UTF8') in marca_telefone) = 0
             and position(convert_to('445566', 'UTF8') in coalesce(marca_lid, ''::bytea)) = 0)
          from public.lgpd_marcas_de_apagamento where organization_id = '${ORG_C}';
      `),
    ).toBe("t");
  });

  it("the extra answers yes to both spellings of the ninth digit, and his lid also", () => {
    expect(apagado(ORG_C, EXTRA, null)).toBe("t");
    expect(apagado(ORG_C, "552187651234", null)).toBe("t");
    expect(apagado(ORG_C, "5521987651234@c.us", null)).toBe("t");
    expect(apagado(ORG_C, null, "445566@lid")).toBe("t");
    expect(apagado(ORG_C, null, "445566")).toBe("t");
  });

  it("the main one continues to respond, the extra landline responds and the plug without main also responds", () => {
    expect(apagado(ORG_C, "+5511976543210", null)).toBe("t");
    expect(apagado(ORG_C, "551176543210", null)).toBe("t");
    expect(apagado(ORG_C, null, "112233@lid")).toBe("t");
    expect(apagado(ORG_C, EXTRA_FIXED, null)).toBe("t");
    expect(apagado(ORG_C, EXTRAWITHOUTPRINCIPAL, null)).toBe("t");
    expect(apagado(ORG_C, "553187650000", null)).toBe("t");
  });

  it("answer no to the extra's neighbor", () => {
    expect(apagado(ORG_C, "+5521987651235", null)).toBe("f");
    expect(apagado(ORG_C, null, "445567@lid")).toBe("f");
  });

  it("anonymizing again does not duplicate any brands", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG_C}', '${WITH_EXTRAS}', gen_random_uuid());`);
    expect(brandsOf(ORG_C)).toBe("4");
  });

  it("the brand of one organization does not reach the other, in both directions", () => {
    expect(apagado(ORG_D, EXTRA, null)).toBe("f");
    expect(apagado(ORG_D, null, "445566@lid")).toBe("f");
    expect(brandsOf(ORG_D)).toBe("0");
    expect(sql(`select count(*) from public.contact_phones where contact_id = '${SAME_EXTRA_IN_D}';`)).toBe("1");

    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG_D}', '${SAME_EXTRA_IN_D}', gen_random_uuid());`);
    expect(brandsOf(ORG_D)).toBe("2");
    expect(apagado(ORG_D, EXTRA, null)).toBe("t");
    expect(brandsOf(ORG_C)).toBe("4");
    expect(apagado(ORG_C, "+5511900001111", null)).toBe("f");
  });

  it("extra with the same number as the main one generates a single brand", () => {


    sql(`
      set session_replication_role = replica;
      insert into public.contacts (id, organization_id, name, phone_number, source_metadata)
        values ('${EXTRA_REPEATS_MAIN}', '${ORG_C}', 'Repetido', '+5541987650000', '{}');
      insert into public.contact_phones (organization_id, contact_id, phone_number, tipo)
        values ('${ORG_C}', '${EXTRA_REPEATS_MAIN}', '+5541987650000', 'celular');
      set session_replication_role = origin;
      select public.fn_lgpd_cascade_redact_contact('${ORG_C}', '${EXTRA_REPEATS_MAIN}', gen_random_uuid());
    `);
    expect(brandsOf(ORG_C)).toBe("5");
  });
});
