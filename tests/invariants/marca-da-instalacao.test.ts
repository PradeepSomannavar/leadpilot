import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABELA = "platform_branding";

/** Roda um SELECT sob outro papel e devolve o erro do Postgres, ou `null`. */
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
});

afterAll(() => {
  sql(`delete from public.${TABELA};`);
});

describe("o PostgREST não serve a marca da instalação", () => {
  it("`anon` não tem privilégio NENHUM — o revoke da 0155 está no baseline", () => {
    expect(privilegiosDe("anon")).toBe("NENHUM");
  });

  it("`authenticated` também não tem — nenhuma tela lê isto pelo client de sessão", () => {
    // Aqui o revoke vai além do precedente da 0143 (que revogou só de `anon`):
    // quem lê esta tabela é o `app/layout.tsx`, no servidor, com o admin client.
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
      `insert into public.${TABELA} (id, app_name) values (1, 'invasor')`,
    );
  });

  it("os papéis EXISTEM e o `set role` funciona — guarda de vacuidade", () => {
    // Se `set role anon` falhasse por outro motivo (papel inexistente), os três
    // casos acima "passariam" com um erro que não fala de privilégio nenhum.
    expect(erroSob("anon", "select 1")).toBeNull();
    expect(erroSob("authenticated", "select 1")).toBeNull();
  });
});

describe("o contrato do schema", () => {
  it("RLS está LIGADA", () => {
    const ligada = sql(`
      select relrowsecurity from pg_class
       where oid = 'public.${TABELA}'::regclass;
    `).trim();
    expect(ligada).toBe("t");
  });

  it("e tem ZERO policies — é a forma explícita de dizer 'ninguém pelo PostgREST'", () => {
    const quantas = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = '${TABELA}';
    `).trim();
    expect(quantas).toBe("0");
  });

  it("NÃO é tenant-aware, e isso é decisão", () => {
    const tem = sql(`
      select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = '${TABELA}'
         and column_name = 'organization_id';
    `).trim();
    expect(tem).toBe("0");
  });

  it("é SINGLETON — a segunda linha é recusada pelo banco, não pela disciplina", () => {
    sql(`insert into public.${TABELA} (id, app_name) values (1, 'primeira');`);
    let erro: string | null = null;
    try {
      sql(`insert into public.${TABELA} (id, app_name) values (2, 'segunda');`);
    } catch (err) {
      erro = motivoDoErro(err);
    }
    expect(erro).toContain("platform_branding_singleton");
    sql(`delete from public.${TABELA};`);
  });

  it("`accent_hex` só aceita `#rrggbb` minúsculo — ou NULL", () => {
    sql(`delete from public.${TABELA};`);
    sql(`insert into public.${TABELA} (id, accent_hex) values (1, '#ff00aa');`);
    sql(`update public.${TABELA} set accent_hex = null where id = 1;`);

    for (const ruim of ["#FFF", "#FFFFFF", "#ff00a", "ff00aa", "azul", "#ff00aa;"]) {
      let erro: string | null = null;
      try {
        sql(`update public.${TABELA} set accent_hex = '${ruim}' where id = 1;`);
      } catch (err) {
        erro = motivoDoErro(err);
      }
      expect(erro, `deveria recusar ${JSON.stringify(ruim)}`).toContain(
        "platform_branding_accent_hex",
      );
    }
    sql(`delete from public.${TABELA};`);
  });

  it("o trigger de `updated_at` está no lugar, uma vez só", () => {
    const quantos = sql(`
      select count(*) from pg_trigger
       where tgrelid = 'public.${TABELA}'::regclass
         and tgname = 'trg_platform_branding_touch'
         and not tgisinternal;
    `).trim();
    expect(quantos).toBe("1");
  });

  it("e ele de fato CARIMBA — existir não é funcionar", () => {
    sql(`delete from public.${TABELA};`);
    sql(`insert into public.${TABELA} (id, app_name) values (1, 'antes');`);
    const antes = sql(`select updated_at from public.${TABELA} where id = 1;`).trim();
    sql(`update public.${TABELA} set app_name = 'depois' where id = 1;`);
    const maisNovo = sql(
      `select (select updated_at from public.${TABELA} where id = 1) > '${antes}'::timestamptz;`,
    ).trim();
    expect(maisNovo).toBe("t");
    sql(`delete from public.${TABELA};`);
  });
});
