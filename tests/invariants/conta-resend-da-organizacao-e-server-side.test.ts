import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";


const ORG = "3287a000-0000-4000-8000-00000000000a";
const ORG_B = "3287a000-0000-4000-8000-00000000000b";
const MEMBERA = "3287a000-1111-4000-8000-000000000001";

const KEY_CRUA = "re_3287_chave_crua_que_nunca_pode_vazar";

const LAST_4 = "azar";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${MEMBERA}', 'conta-resend-a@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'conta-resend-a', 'Conta Resend A', 'Conta Resend A'),
      ('${ORG_B}', 'conta-resend-b', 'Conta Resend B', 'Conta Resend B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${MEMBERA}', '${ORG}', 'admin', now()) on conflict do nothing;
    -- A linha da conta, no MESMO formato que a action grava: cifra bytea +
    -- last4 + from_email. A cifra aqui é artificial (md5), mas o contrato que
    -- o teste mede é o da GRAVAÇÃO: bytea opaco, chave em claro em lugar
    -- nenhum, last4 de exatamente 4 caracteres.
    insert into public.organization_resend_accounts
        (organization_id, api_key_ciphertext, api_key_iv, api_key_tag, api_key_last4, from_email)
      values
        ('${ORG}',
         decode(md5('cifra-3287'), 'hex'),
         decode(md5('iv-3287'), 'hex'),
         decode(md5('tag-3287'), 'hex'),
         '${LAST_4}',
         'envio@empresa-a.invariant.test')
      on conflict (organization_id) do nothing;
  `);
});

afterAll(() => {

  sql(`
    delete from public.organization_resend_accounts where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.user_organizations where user_id = '${MEMBERA}' and organization_id in ('${ORG}', '${ORG_B}');
    delete from public.organizations where id in ('${ORG}', '${ORG_B}');
    delete from auth.users where id = '${MEMBERA}';
  `);
});

describe("the organization's Resend account is deny-all for the browser", () => {
  it("the table EXISTS in the baseline — probe positive control", () => {
    const exists = sql(`
      select count(*) from information_schema.tables
       where table_schema = 'public' and table_name = 'organization_resend_accounts';
    `);
    expect(exists, "`organization_resend_accounts` não está no baseline — o kit self-host não a cria").toBe("1");
  });

  it("RLS is ON — the second step, for the day the grant returns", () => {
    const enabled = sql(`
      select relrowsecurity from pg_class where oid = 'public.organization_resend_accounts'::regclass;
    `);
    expect(enabled, "RLS desligada: o revoke vira a única defesa").toBe("t");
  });

  it("there is no policy — serving this table was never the intention", () => {
    const howmany = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'organization_resend_accounts';
    `);
    expect(
      howmany,
      "alguém criou policy: a tabela passa a ser SERVIDA pelo PostgREST, e a chave " +
        "fica atrás de uma regra em vez de atrás da ausência de privilégio",
    ).toBe("0");
  });

  it("`anon` and `authenticated` have NO privileges at all — 0769 revoke is the first defense", () => {


    const withoutPrivilege = sql(`
      select bool_and(not has_table_privilege(r, 'public.organization_resend_accounts', o))
        from unnest(array['anon', 'authenticated']) r
       cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) o;
    `);
    expect(withoutPrivilege, "anon/authenticated têm privilégio na tabela da chave").toBe("t");
  });

  it("`service_role` CONTINUES with privilege — the role that the worker and actions use", () => {


    expect(sql(`select has_table_privilege('service_role', 'public.organization_resend_accounts', 'SELECT');`)).toBe("t");
  });

  it("no view (not even materialized) exposes the table — last4 does not leak through a back door", () => {
    const ports = sql(`
      select (select count(*) from pg_views
               where schemaname = 'public' and definition like '%organization_resend_accounts%')
           + (select count(*) from pg_matviews
               where schemaname = 'public' and definition like '%organization_resend_accounts%');
    `);
    expect(ports, "uma view expõe organization_resend_accounts — o last4 ganhou uma segunda porta").toBe("0");
  });

  it("the recorded secret is CIPHER: bytea, and the only text of the key is the 4-character last4", () => {
    const columns = sql(`
      select string_agg(column_name || ':' || data_type, ',' order by column_name)
        from information_schema.columns
       where table_schema = 'public' and table_name = 'organization_resend_accounts'
         and column_name in ('api_key_ciphertext', 'api_key_iv', 'api_key_tag', 'api_key_last4');
    `);
    expect(columns).toBe(
      "api_key_ciphertext:bytea,api_key_iv:bytea,api_key_last4:text,api_key_tag:bytea",
    );



    expect(
      sql(`select length(api_key_last4) from public.organization_resend_accounts where organization_id = '${ORG}';`),
    ).toBe("4");
    expect(
      sql(`
        select bool_and(
                 position(convert_to('${KEY_CRUA}', 'UTF8') in coalesce(api_key_ciphertext, ''::bytea)) = 0
             and position(convert_to('${KEY_CRUA}', 'UTF8') in coalesce(api_key_iv, ''::bytea)) = 0
             and position(convert_to('${KEY_CRUA}', 'UTF8') in coalesce(api_key_tag, ''::bytea)) = 0)
          from public.organization_resend_accounts
         where organization_id = '${ORG}';
      `),
      "a chave em claro aparece em alguma coluna do envelope — a cifra virou decoração",
    ).toBe("t");
  });
});

describe("the seeded line in an organization is not read by authenticated nor by anon", () => {
  it("positive control: the bank has EXACTLY the line of the owner organization", () => {
    expect(sql(`select count(*) from public.organization_resend_accounts;`)).toBe("1");
    expect(
      sql(`select count(*) from public.organization_resend_accounts where organization_id = '${ORG}';`),
    ).toBe("1");
    expect(
      sql(`select count(*) from public.organization_resend_accounts where organization_id = '${ORG_B}';`),
    ).toBe("0");
  });

  it("member of OWN organization with JWT authenticated is BARRED — permission denied, not zero lines", () => {
    expect(() =>
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${MEMBERA}"}', false);
        select count(*) from public.organization_resend_accounts;
      `),
    ).toThrow(/permission denied/);
  });

  it("`anon` is also BARRED when reading", () => {
    expect(() =>
      sql(`
        set role anon;
        select count(*) from public.organization_resend_accounts;
      `),
    ).toThrow(/permission denied/);
  });

  it("the encrypted key NEVER appears in the payload: authenticated is blocked even in `api_key_last4`", () => {
    for (const column of ["api_key_last4", "api_key_ciphertext"]) {
      expect(() =>
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${MEMBERA}"}', false);
          select ${column} from public.organization_resend_accounts;
        `),
        `${column} saiu num payload para authenticated`,
      ).toThrow(/permission denied/);
    }
  });

  it("direct writing by authenticated is barred — the upsert is from the server", () => {
    expect(() =>
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${MEMBERA}"}', false);
        insert into public.organization_resend_accounts
            (organization_id, api_key_ciphertext, api_key_iv, api_key_tag, api_key_last4, from_email)
          values ('${ORG_B}', '\\x00'::bytea, '\\x00'::bytea, '\\x00'::bytea, 'vazou', 'vazou@invariant.test');
      `),
    ).toThrow(/permission denied/);
  });

  it("service_role has only the four explicit CRUD privileges", () => {
    const acl = sql(`
      select string_agg(a.privilege_type, ',' order by a.privilege_type)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(c.relacl) a
      join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public' and c.relname = 'organization_resend_accounts'
        and r.rolname = 'service_role';
    `);
    expect(acl).toBe("DELETE,INSERT,SELECT,UPDATE");
  });

  it("there is no direct grant to PUBLIC, anon or authenticated, of any privilege", () => {
    expect(sql(`
      select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(c.relacl) a
      left join pg_roles r on r.oid = a.grantee
      where n.nspname = 'public' and c.relname = 'organization_resend_accounts'
        and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'));
    `)).toBe("0");


    expect(sql(`
      select bool_and(not has_table_privilege(r, 'public.organization_resend_accounts', o))
        from unnest(array['anon', 'authenticated']) r
       cross join unnest(
         array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
         || case when current_setting('server_version_num')::int >= 170000
              then array['MAINTAIN'] else array[]::text[] end
       ) o;
    `)).toBe("t");
  });

  it("service_role inserts, reads, updates and deletes account without gaining TRUNCATE", () => {
    sql(`set role service_role;
      insert into public.organization_resend_accounts
        (organization_id,api_key_ciphertext,api_key_iv,api_key_tag,api_key_last4,from_email)
      values ('${ORG_B}',decode('00','hex'),decode('00','hex'),decode('00','hex'),'crud','crud@invariant.test');
    `);
    expect(sql(`set role service_role; select from_email from public.organization_resend_accounts where organization_id='${ORG_B}';`).split('\n').at(-1)).toBe("crud@invariant.test");
    sql(`set role service_role; update public.organization_resend_accounts set from_email='atualizado@invariant.test' where organization_id='${ORG_B}';`);
    expect(sql(`set role service_role; select from_email from public.organization_resend_accounts where organization_id='${ORG_B}';`).split('\n').at(-1)).toBe("atualizado@invariant.test");
    sql(`set role service_role; delete from public.organization_resend_accounts where organization_id='${ORG_B}';`);
    expect(sql(`set role service_role; select count(*) from public.organization_resend_accounts where organization_id='${ORG_B}';`).split('\n').at(-1)).toBe("0");
    expect(sql(`select has_table_privilege('service_role','public.organization_resend_accounts','TRUNCATE');`)).toBe("f");
  });
});
