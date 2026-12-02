import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLE = "map_provider_credentials";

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

describe("PostgREST does not serve the map key", () => {
  it("the table EXISTS in the baseline — probe positive control", () => {
    const exists = sql(`
      select count(*) from information_schema.tables where table_schema = 'public' and table_name = '${TABLE}';
    `).trim();
    expect(exists, "a 0504 não chegou ao baseline — o kit self-host não cria a tabela").toBe("1");
  });

  it("`anon` and `authenticated` have NO privileges", () => {
    expect(privilegesOf("anon")).toBe("NENHUM");
    expect(privilegesOf("authenticated")).toBe("NENHUM");
  });

  it("`service_role` CONTINUES with privilege — positive control over the role they use", () => {
    const p = privilegesOf("service_role");
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(p).toContain(priv);
  });

  it("reading under `anon` and under `authenticated` is BARRED — permission denied, not zero lines", () => {
    for (const role of ["anon", "authenticated"]) {
      const error = errorUnder(role, `select api_key_encrypted from public.${TABLE}`);
      expect(error, `\`${role}\` leu a tabela SEM erro — a chave está exposta`).not.toBeNull();
      expect(error).toContain("permission denied");
    }
  });

  it("RLS on and no policy", () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'public.${TABLE}'::regclass;`).trim()).toBe("t");
    expect(sql(`select count(*) from pg_policies where schemaname = 'public' and tablename = '${TABLE}';`).trim()).toBe("0");
  });

  it("`organization_id` NOT NULL with cascading FK, and one key per provider per organization", () => {
    expect(
      sql(`
        select is_nullable from information_schema.columns
         where table_schema = 'public' and table_name = '${TABLE}' and column_name = 'organization_id';
      `).trim(),
    ).toBe("NO");
    expect(
      sql(`
        select confdeltype from pg_constraint
         where conrelid = 'public.${TABLE}'::regclass and contype = 'f'
           and confrelid = 'public.organizations'::regclass;
      `).trim(),
    ).toBe("c");
    expect(
      sql(`
        select count(*) from pg_indexes
         where schemaname = 'public' and tablename = '${TABLE}'
           and indexdef ilike '%unique%(organization_id, provider)%';
      `).trim(),
    ).toBe("1");
  });
});
