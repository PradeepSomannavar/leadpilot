import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLE = "platform_smtp_settings";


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

describe("PostgREST does not match the installation's SMTP configuration", () => {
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
      "alguém criou policy: a tabela passa a ser SERVIDA, e a senha do SMTP " +
        "fica atrás de uma regra em vez de atrás da ausência de privilégio",
    ).toBe("0");
  });
});

describe("the SMTP password is recorded encrypted, and returned by decryption", () => {
  it("the column is bytea and what is written is NOT read in clear", () => {
    const password = "senha-smtp-secreta-de-teste-0333";
    sql(`
      insert into public.${TABLE} (id, smtp_host, smtp_port, smtp_security, smtp_password_encrypted)
      values (
        1,
        'smtp.example.com',
        587,
        'starttls',
        public.fn_encrypt_oauth('${password}')
      )
      on conflict (id) do update set
        smtp_password_encrypted = excluded.smtp_password_encrypted;
    `);

    const raw = sql(
      `select encode(smtp_password_encrypted, 'escape')
         from public.${TABLE} where id = 1;`,
    );
    expect(raw.includes(password), "a senha SMTP está legível na coluna — fn_encrypt_oauth não foi aplicada").toBe(
      false,
    );

    const decifrado = sql(
      `select public.fn_decrypt_oauth(smtp_password_encrypted)
         from public.${TABLE} where id = 1;`,
    ).trim();
    expect(decifrado, "a decifra não devolveu o que foi gravado").toBe(password);
  });

  it("the singleton is a singleton — you cannot have two SMTP configurations in the same installation", () => {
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
