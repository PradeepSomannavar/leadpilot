import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABELA = "platform_meta_app";

/** Roda um comando sob outro papel e devolve o erro do Postgres, ou `null`. */
function erroSob(papel: string, comando: string): string | null {
  try {
    sql(`set role ${papel};\n${comando};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function esperaBarrado(papel: string, comando: string): void {
  const erro = erroSob(papel, comando);
  expect(erro, `\`${papel}\` executou "${comando}" SEM erro — a tabela está exposta`).not.toBeNull();
  expect(erro).toContain("permission denied");
}

function privilegiosDe(papel: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public'
       and table_name = '${TABELA}'
       and grantee = '${papel}';
  `).trim();
}

beforeAll(() => {
  sql(`delete from public.${TABELA};`);

  sql(`
    insert into private.app_secrets (name, value)
    values ('nuvemshop_oauth_key', 'chave-de-teste-do-harness-0255-nao-e-segredo')
    on conflict (name) do nothing;
  `);
});

afterAll(() => {
  sql(`delete from public.${TABELA};`);
});

describe("o PostgREST não serve o app da Meta da instalação", () => {
  it("`anon` não tem privilégio NENHUM", () => {
    expect(privilegiosDe("anon")).toBe("NENHUM");
  });

  it("`authenticated` também não tem — nenhuma tela lê isto pelo client de sessão", () => {
    // Quem lê é `lib/channels/meta/app.ts`, no servidor, com o admin client.
    expect(privilegiosDe("authenticated")).toBe("NENHUM");
  });

  it("`service_role` CONTINUA com privilégio — controle positivo da sonda", () => {
    const privilegios = privilegiosDe("service_role");
    expect(privilegios).toContain("SELECT");
    expect(privilegios).toContain("INSERT");
    expect(privilegios).toContain("UPDATE");
  });

  it("`anon` é BARRADO ao ler — permission denied, não zero linhas", () => {
    esperaBarrado("anon", `select id from public.${TABELA}`);
  });

  it("`authenticated` é BARRADO ao ler", () => {
    esperaBarrado("authenticated", `select id from public.${TABELA}`);
  });

  it("`authenticated` é BARRADO ao escrever", () => {
    esperaBarrado(
      "authenticated",
      `insert into public.${TABELA} (id) values (1)`,
    );
  });

  it("a RLS está LIGADA — o segundo degrau, para o dia em que o grant voltar", () => {
    const ligada = sql(`
      select relrowsecurity from pg_class
       where oid = 'public.${TABELA}'::regclass;
    `).trim();
    expect(ligada, "RLS desligada: o revoke vira a única defesa").toBe("t");
  });

  it("não há policy nenhuma — servir esta tabela nunca foi a intenção", () => {
    const quantas = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = '${TABELA}';
    `).trim();
    expect(
      quantas,
      "alguém criou policy: a tabela passa a ser SERVIDA, e o App Secret que assina " +
        "a entrega do webhook fica atrás de uma regra em vez de atrás da ausência de privilégio",
    ).toBe("0");
  });
});

describe("os dois segredos são gravados cifrados, e voltam pela decifra", () => {
  it("as colunas são bytea e o que se grava NÃO se lê em claro", () => {
    const segredo = "segredo-de-app-de-teste-0255";
    const token = "token-de-verificacao-de-teste-0255";
    sql(`
      insert into public.${TABELA} (id, app_secret_encrypted, verify_token_encrypted)
      values (
        1,
        public.fn_encrypt_oauth('${segredo}'),
        public.fn_encrypt_oauth('${token}')
      )
      on conflict (id) do update set
        app_secret_encrypted = excluded.app_secret_encrypted,
        verify_token_encrypted = excluded.verify_token_encrypted;
    `);

    const cru = sql(
      `select encode(app_secret_encrypted, 'escape') || '\\n' || encode(verify_token_encrypted, 'escape')
         from public.${TABELA} where id = 1;`,
    );
    expect(cru.includes(segredo), "o App Secret está legível na coluna — fn_encrypt_oauth não foi aplicada").toBe(
      false,
    );
    expect(
      cru.includes(token),
      "o verify token está legível na coluna — quem lê a tabela copia a credencial do webhook",
    ).toBe(false);

    const decifrado = sql(
      `select public.fn_decrypt_oauth(app_secret_encrypted) || '|' ||
              public.fn_decrypt_oauth(verify_token_encrypted)
         from public.${TABELA} where id = 1;`,
    ).trim();
    expect(decifrado, "a decifra não devolveu o que foi gravado — o par não fecha").toBe(`${segredo}|${token}`);
  });

  it("o singleton é singleton — não dá para ter dois apps da Meta na mesma instalação", () => {
    const erro = (() => {
      try {
        sql(`insert into public.${TABELA} (id) values (2);`);
        return null;
      } catch (err) {
        return motivoDoErro(err);
      }
    })();
    expect(erro, "aceitou uma segunda linha: o CHECK do singleton não está no baseline").not.toBeNull();
  });
});
