import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLE = "platform_meta_app";


function errorUnder(role: string, command: string): string | null {
  try {
    sql(`set role ${role};\n${command};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function waitBlocked(role: string, command: string): void {
  const error = errorUnder(role, command);
  expect(error, `\`${role}\` executou "${command}" SEM erro — a tabela está exposta`).not.toBeNull();
  expect(error).toContain("permission denied");
}

function privilegesOf(role: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public'
       and table_name = '${TABLE}'
       and grantee = '${role}';
  `).trim();
}

beforeAll(() => {
  sql(`delete from public.${TABLE};`);

  sql(`
    insert into private.app_secrets (name, value)
    values ('nuvemshop_oauth_key', 'chave-de-teste-do-harness-0255-nao-e-segredo')
    on conflict (name) do nothing;
  `);
});

afterAll(() => {
  sql(`delete from public.${TABLE};`);
});

describe("PostgREST does not serve the installation Meta app", () => {
  it("`anon` has NO privileges", () => {
    expect(privilegesOf("anon")).toBe("NENHUM");
  });

  it("`authenticated` doesn't have it either — no screen reads this from the session client", () => {

    expect(privilegesOf("authenticated")).toBe("NENHUM");
  });

  it("`service_role` CONTINUES with privilege — positive probe control", () => {
    const privileges = privilegesOf("service_role");
    expect(privileges).toContain("SELECT");
    expect(privileges).toContain("INSERT");
    expect(privileges).toContain("UPDATE");
  });

  it("`anon` is BARRED from reading — permission denied, not zero lines", () => {
    waitBlocked("anon", `select id from public.${TABLE}`);
  });

  it("`authenticated` is BARRED when reading", () => {
    waitBlocked("authenticated", `select id from public.${TABLE}`);
  });

  it("`authenticated` is BARRED when writing", () => {
    waitBlocked(
      "authenticated",
      `insert into public.${TABLE} (id) values (1)`,
    );
  });

  it("RLS is ON — the second step, for the day the grant returns", () => {
    const enabled = sql(`
      select relrowsecurity from pg_class
       where oid = 'public.${TABLE}'::regclass;
    `).trim();
    expect(enabled, "RLS desligada: o revoke vira a única defesa").toBe("t");
  });

  it("there is no policy — serving this table was never the intention", () => {
    const howmany = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = '${TABLE}';
    `).trim();
    expect(
      howmany,
      "alguém criou policy: a tabela passa a ser SERVIDA, e o App Secret que assina " +
        "a entrega do webhook fica atrás de uma regra em vez de atrás da ausência de privilégio",
    ).toBe("0");
  });
});

describe("the two secrets are recorded encrypted, and returned by decryption", () => {
  it("the columns are bytea and what is written is NOT read in clear", () => {
    const secret = "segredo-de-app-de-teste-0255";
    const token = "token-de-verificacao-de-teste-0255";
    sql(`
      insert into public.${TABLE} (id, app_secret_encrypted, verify_token_encrypted)
      values (
        1,
        public.fn_encrypt_oauth('${secret}'),
        public.fn_encrypt_oauth('${token}')
      )
      on conflict (id) do update set
        app_secret_encrypted = excluded.app_secret_encrypted,
        verify_token_encrypted = excluded.verify_token_encrypted;
    `);

    const raw = sql(
      `select encode(app_secret_encrypted, 'escape') || '\\n' || encode(verify_token_encrypted, 'escape')
         from public.${TABLE} where id = 1;`,
    );
    expect(raw.includes(secret), "o App Secret está legível na coluna — fn_encrypt_oauth não foi aplicada").toBe(
      false,
    );
    expect(
      raw.includes(token),
      "o verify token está legível na coluna — quem lê a tabela copia a credencial do webhook",
    ).toBe(false);

    const decifrado = sql(
      `select public.fn_decrypt_oauth(app_secret_encrypted) || '|' ||
              public.fn_decrypt_oauth(verify_token_encrypted)
         from public.${TABLE} where id = 1;`,
    ).trim();
    expect(decifrado, "a decifra não devolveu o que foi gravado — o par não fecha").toBe(`${secret}|${token}`);
  });

  it("the singleton is a singleton — you can't have two Meta apps in the same installation", () => {
    const error = (() => {
      try {
        sql(`insert into public.${TABLE} (id) values (2);`);
        return null;
      } catch (err) {
        return motivoDoErro(err);
      }
    })();
    expect(error, "aceitou uma segunda linha: o CHECK do singleton não está no baseline").not.toBeNull();
  });
});
