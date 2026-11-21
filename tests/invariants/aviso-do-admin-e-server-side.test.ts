import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABELA = "avisos";

function erroSob(papel: string, comando: string): string | null {
  try {
    sql(`set role ${papel};\n${comando};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function privilegiosDe(papel: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = '${TABELA}' and grantee = '${papel}';
  `).trim();
}

describe("o PostgREST não serve o aviso escrito pelo admin", () => {
  it("a tabela EXISTE no baseline — controle positivo da sonda", () => {
    // Sem esta guarda, um baseline em que o bloco da 9059 não chegou faria os
    // `count(*)` abaixo devolverem 0 e o arquivo inteiro passar por AUSÊNCIA.
    const existe = sql(`
      select count(*) from information_schema.tables
       where table_schema = 'public' and table_name = '${TABELA}';
    `).trim();
    expect(existe, "a 9043 não chegou ao baseline — o kit self-host não cria a tabela").toBe("1");
  });

  it("`anon` e `authenticated` não têm privilégio NENHUM", () => {
    expect(privilegiosDe("anon")).toBe("NENHUM");
    expect(privilegiosDe("authenticated")).toBe("NENHUM");
  });

  it("`service_role` CONTINUA com privilégio — controle positivo do papel que usa", () => {
    const p = privilegiosDe("service_role");
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(p).toContain(priv);
  });

  it("LIGAR sob `anon` e sob `authenticated` é BARRADO — permission denied, não zero linhas", () => {
    for (const papel of ["anon", "authenticated"]) {
      const erro = erroSob(papel, `select titulo, corpo from public.${TABELA}`);
      expect(erro, `\`${papel}\` leu a tabela SEM erro — o rascunho do cliente está exposto`).not.toBeNull();
      expect(erro).toContain("permission denied");
    }
  });

  it("ESCREVER sob `anon` e sob `authenticated` é BARRADO nos três verbos", () => {
    const comandos = [
      `insert into public.${TABELA} (organization_id, titulo, corpo) values (gen_random_uuid(), 'x', 'y')`,
      `update public.${TABELA} set titulo = 'x'`,
      `delete from public.${TABELA}`,
    ];
    for (const papel of ["anon", "authenticated"]) {
      for (const comando of comandos) {
        const erro = erroSob(papel, comando);
        expect(erro, `\`${papel}\` executou \`${comando}\` SEM erro`).not.toBeNull();
        expect(erro).toContain("permission denied");
      }
    }
  });

  it("RLS ligada e nenhuma policy ALCANÇÁVEL por anon/authenticated", () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'public.${TABELA}'::regclass;`).trim()).toBe("t");
    const alcancaveis = sql(`
      select coalesce(string_agg(policyname || ' (' || roles::text || ')', ', '), 'NENHUMA')
        from pg_policies
       where schemaname = 'public' and tablename = '${TABELA}'
         and roles && array['public', 'anon', 'authenticated']::name[];
    `).trim();
    expect(alcancaveis, "policy alcançável por anon/authenticated serve a tabela pelo PostgREST").toBe(
      "NENHUMA",
    );
  });

  it("`organization_id` NOT NULL com FK em cascata, e `autor_id` que sobrevive ao autor", () => {
    expect(
      sql(`
        select is_nullable from information_schema.columns
         where table_schema = 'public' and table_name = '${TABELA}' and column_name = 'organization_id';
      `).trim(),
      "aviso sem organização não teria dono e escaparia da varredura de tenant",
    ).toBe("NO");
    expect(
      sql(`
        select confdeltype from pg_constraint
         where conrelid = 'public.${TABELA}'::regclass and contype = 'f'
           and confrelid = 'public.organizations'::regclass;
      `).trim(),
      "apagar a organização tem de levar os avisos dela junto",
    ).toBe("c");
    // `set null`, não `cascade`: o aviso continua valendo depois que o admin que
    // o escreveu sai da empresa — o que caduca é o autor, não o recado.
    expect(
      sql(`
        select confdeltype from pg_constraint
         where conrelid = 'public.${TABELA}'::regclass and contype = 'f'
           and confrelid = 'auth.users'::regclass;
      `).trim(),
      "apagar o autor não pode apagar o aviso que já foi para o time",
    ).toBe("n");
  });

  it("o apêndice do baseline ESPELHA a migration: o índice (organização, publicação) existe", () => {
    expect(
      sql(`
        select count(*) from pg_indexes
         where schemaname = 'public' and tablename = '${TABELA}'
           and indexname = 'avisos_org_publicar_idx';
      `).trim(),
    ).toBe("1");
  });
});
