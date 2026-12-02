import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";


const ORG = "90940000-0000-4000-8000-000000000001";
const ORG_B = "90940000-0000-4000-8000-000000000002";
const ADMIN = "90940000-1111-4000-8000-000000000001";
const SESSIONA = "90940000-2222-4000-8000-000000000001";
const SESSIONA_2 = "90940000-2222-4000-8000-000000000002";
const SESSIONB = "90940000-2222-4000-8000-000000000003";
const SESSIONOFICIALA = "90940000-2222-4000-8000-000000000004";
const TEMPLATE = "90940000-3333-4000-8000-000000000001";
const TEMPLATE_2 = "90940000-3333-4000-8000-000000000002";
const TEMPLATE_B = "90940000-3333-4000-8000-000000000003";
const TEMPLATE_OF_ACCOUNT = "90940000-3333-4000-8000-000000000004";
const TEMPLATE_DESCARTAVEL = "90940000-3333-4000-8000-000000000005";

function member(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function value(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}

function define(channel: string, template: string | null): string {
  const p = template === null ? "null" : `'${template}'`;
  return `${member(ADMIN)}
    select public.fn_definir_aviso_de_caso('${ORG}', '${channel}', '+5531900000001', null, false, false, false,
      p_modelo => ${p});`;
}

function errorOf(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

const BODY = `'[{"type":"BODY","text":"Aviso: {{1}}"}]'::jsonb`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${ADMIN}', 'aviso-9094-admin-a@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'aviso-9094-a', 'Aviso 9094 A', 'Aviso 9094 A'),
      ('${ORG_B}', 'aviso-9094-b', 'Aviso 9094 B', 'Aviso 9094 B')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${ADMIN}', '${ORG}', 'admin', now()) on conflict do nothing;

    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA}', '${ORG}', 'aviso-9094-a', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA_2}', '${ORG}', 'aviso-9094-a2', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONB}', '${ORG_B}', 'aviso-9094-b', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, provider, meta_phone_number_id, meta_waba_id, status, webhook_secret_encrypted)
        values ('${SESSIONOFICIALA}', '${ORG}', 'meta_cloud', '9094-pn', '9094-conta', 'WORKING', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.meta_templates (id, organization_id, waba_id, name, language, status, components, contract_hash, channel_session_id) values
      ('${TEMPLATE}',  '${ORG}', 'conta-a',    'aviso_a', 'pt_BR', 'APPROVED', ${BODY}, '', '${SESSIONA}'),
      ('${TEMPLATE_2}', '${ORG}', 'conta-a2',   'aviso_a2', 'pt_BR', 'APPROVED', ${BODY}, '', '${SESSIONA_2}'),
      ('${TEMPLATE_B}',  '${ORG_B}', 'conta-b',    'aviso_b', 'pt_BR', 'APPROVED', ${BODY}, '', '${SESSIONB}'),
      ('${TEMPLATE_OF_ACCOUNT}', '${ORG}', '9094-conta', 'aviso_conta', 'pt_BR', 'APPROVED', ${BODY}, '', null),
      ('${TEMPLATE_DESCARTAVEL}', '${ORG}', 'conta-a', 'aviso_descartavel', 'pt_BR', 'APPROVED', ${BODY}, '', '${SESSIONA}')
      on conflict do nothing;
  `);
});

describe("9094 — the model is from this organization and this connection", () => {
  it("POSITIVE CONTROL: the model of the connection itself is recorded", () => {
    sql(define(SESSIONA, TEMPLATE));
    expect(value(`select modelo_id from public.config_aviso_de_caso where organization_id = '${ORG}'`)).toBe(
      TEMPLATE,
    );
  });

  it("the NEIGHBOR model is rejected by the function, with the code that the route translates", () => {
    expect(errorOf(define(SESSIONA, TEMPLATE_B))).toMatch(/aviso_de_caso_modelo_invalido/);
  });

  it("…and by the composed FK, in a writing that doesn’t even go through the function", () => {
    sql(define(SESSIONA, TEMPLATE));
    expect(
      errorOf(`update public.config_aviso_de_caso set modelo_id = '${TEMPLATE_B}' where organization_id = '${ORG}';`),
    ).toMatch(/config_aviso_de_caso_modelo_org_fkey|foreign key/);
    expect(value(`select modelo_id from public.config_aviso_de_caso where organization_id = '${ORG}'`)).toBe(
      TEMPLATE,
    );
  });

  it("the model of OTHER number of the same organization is refused", () => {
    expect(errorOf(define(SESSIONA, TEMPLATE_2))).toMatch(/aviso_de_caso_modelo_invalido/);
  });

  it("on the official direct number, the line WITHOUT connection to his account serves", () => {
    sql(define(SESSIONOFICIALA, TEMPLATE_OF_ACCOUNT));
    expect(value(`select modelo_id from public.config_aviso_de_caso where organization_id = '${ORG}'`)).toBe(
      TEMPLATE_OF_ACCOUNT,
    );
  });

  it("…and the same unconnected line does NOT serve another number", () => {
    expect(errorOf(define(SESSIONA, TEMPLATE_OF_ACCOUNT))).toMatch(/aviso_de_caso_modelo_invalido/);
  });

  it("`null` clears the model — that's what switching to free text writes", () => {
    sql(define(SESSIONA, TEMPLATE));
    sql(define(SESSIONA, null));
    expect(value(`select coalesce(modelo_id::text, 'nulo') from public.config_aviso_de_caso where organization_id = '${ORG}'`)).toBe(
      "nulo",
    );
  });

  it("the model lives with the destination `responsavel` (9078): both are recorded", () => {
    sql(`${member(ADMIN)}
      select public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531900000001', null, false, false, false,
        p_destino_modo => 'responsavel', p_modelo => '${TEMPLATE}');`);
    expect(
      value(`select destino_modo || ':' || modelo_id from public.config_aviso_de_caso where organization_id = '${ORG}'`),
    ).toBe(`responsavel:${TEMPLATE}`);
  });

  it("the 7-argument call is still valid and writes without a model", () => {
    sql(define(SESSIONA, TEMPLATE));
    sql(`${member(ADMIN)}
      select public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531900000001', null, false, false, false);`);
    expect(value(`select coalesce(modelo_id::text, 'nulo') from public.config_aviso_de_caso where organization_id = '${ORG}'`)).toBe(
      "nulo",
    );
  });
});

describe("9094 — deleting the model does not erase or lock the configuration", () => {
  it("the DELETE of the model passes, and the configuration is left without a model", () => {
    sql(define(SESSIONA, TEMPLATE_DESCARTAVEL));
    sql(`delete from public.meta_templates where id = '${TEMPLATE_DESCARTAVEL}';`);
    expect(
      value(`select coalesce(modelo_id::text, 'nulo') || ':' || channel_session_id from public.config_aviso_de_caso where organization_id = '${ORG}'`),
    ).toBe(`nulo:${SESSIONA}`);
  });
});

describe("9094 — the new signature", () => {
  it("anon does not have EXECUTE in the 10-parameter function", () => {
    expect(
      value(
        `select has_function_privilege('anon', 'public.fn_definir_aviso_de_caso(uuid,uuid,text,text,boolean,boolean,boolean,text,jsonb,uuid)', 'EXECUTE')::text`,
      ),
    ).toBe("false");
  });

  it("the 9-parameter one no longer exists — otherwise PostgREST would have two", () => {
    expect(
      value(
        `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'fn_definir_aviso_de_caso'`,
      ),
    ).toBe("1");
  });
});
