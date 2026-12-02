import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLE = "avisos";

function errorUnder(role: string, command: string): string | null {
  try {
    sql(`set role ${role};\n${command};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function privilegesOf(role: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = '${TABLE}' and grantee = '${role}';
  `).trim();
}

describe("PostgREST does not serve the warning written by the admin", () => {
  it("the table EXISTS in the baseline — probe positive control", () => {


    const exists = sql(`
      select count(*) from information_schema.tables
       where table_schema = 'public' and table_name = '${TABLE}';
    `).trim();
    expect(exists, "a 9043 não chegou ao baseline — o kit self-host não cria a tabela").toBe("1");
  });

  it("`anon` and `authenticated` have NO privileges", () => {
    expect(privilegesOf("anon")).toBe("NENHUM");
    expect(privilegesOf("authenticated")).toBe("NENHUM");
  });

  it("`service_role` CONTINUES with privilege — positive control over the role they use", () => {
    const p = privilegesOf("service_role");
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(p).toContain(priv);
  });

  it("CALLING under `anon` and under `authenticated` is BARRED — permission denied, not zero lines", () => {
    for (const role of ["anon", "authenticated"]) {
      const error = errorUnder(role, `select titulo, corpo from public.${TABLE}`);
      expect(error, `\`${role}\` leu a tabela SEM erro — o rascunho do cliente está exposto`).not.toBeNull();
      expect(error).toContain("permission denied");
    }
  });

  it("WRITE under `anon` and under `authenticated` is BARRED in all three verbs", () => {
    const commands = [
      `insert into public.${TABLE} (organization_id, titulo, corpo) values (gen_random_uuid(), 'x', 'y')`,
      `update public.${TABLE} set titulo = 'x'`,
      `delete from public.${TABLE}`,
    ];
    for (const role of ["anon", "authenticated"]) {
      for (const command of commands) {
        const error = errorUnder(role, command);
        expect(error, `\`${role}\` executou \`${command}\` SEM erro`).not.toBeNull();
        expect(error).toContain("permission denied");
      }
    }
  });

  it("RLS on and no policy REACHABLE by anon/authenticated", () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'public.${TABLE}'::regclass;`).trim()).toBe("t");
    const alcancaveis = sql(`
      select coalesce(string_agg(policyname || ' (' || roles::text || ')', ', '), 'NENHUMA')
        from pg_policies
       where schemaname = 'public' and tablename = '${TABLE}'
         and roles && array['public', 'anon', 'authenticated']::name[];
    `).trim();
    expect(alcancaveis, "policy alcançável por anon/authenticated serve a tabela pelo PostgREST").toBe(
      "NENHUMA",
    );
  });

  it("`organization_id` NOT NULL with cascading FK, and `autor_id` which survives the author", () => {
    expect(
      sql(`
        select is_nullable from information_schema.columns
         where table_schema = 'public' and table_name = '${TABLE}' and column_name = 'organization_id';
      `).trim(),
      "aviso sem organização não teria dono e escaparia da varredura de tenant",
    ).toBe("NO");
    expect(
      sql(`
        select confdeltype from pg_constraint
         where conrelid = 'public.${TABLE}'::regclass and contype = 'f'
           and confrelid = 'public.organizations'::regclass;
      `).trim(),
      "apagar a organização tem de levar os avisos dela junto",
    ).toBe("c");


    expect(
      sql(`
        select confdeltype from pg_constraint
         where conrelid = 'public.${TABLE}'::regclass and contype = 'f'
           and confrelid = 'auth.users'::regclass;
      `).trim(),
      "apagar o autor não pode apagar o aviso que já foi para o time",
    ).toBe("n");
  });

  it("the baseline appendix MIRRORS the migration: the index (organization, publication) exists", () => {
    expect(
      sql(`
        select count(*) from pg_indexes
         where schemaname = 'public' and tablename = '${TABLE}'
           and indexname = 'avisos_org_publicar_idx';
      `).trim(),
    ).toBe("1");
  });
});
