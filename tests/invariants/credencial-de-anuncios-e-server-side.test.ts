import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { motivoDoErro, sql } from "./psql-transporte";


const TABLES = [
  "ad_platform_connections",
  "ad_conversion_dispatches",
  "ad_insights_connections",
  "ad_hierarchy_cache",
] as const;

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

function privilegesOf(role: string, table: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public'
       and table_name = '${table}'
       and grantee = '${role}';
  `).trim();
}

describe("the `rls-isolation` list and this one do not overlap", () => {
  it.each(TABLES)("`%s` is NOT in `TABLES` of rls-isolation — and cannot enter", (table) => {
    const source = readFileSync(join(__dirname, "rls-isolation.test.ts"), "utf8");
    const list = /export const TABLES = \[([\s\S]*?)\] as const;/.exec(source);
    expect(list, "não achei `export const TABLES` no rls-isolation — a sonda cegou").not.toBeNull();



    const inList = (list?.[1] ?? "")
      .split("\n")
      .map((l) => /^\s*"([a-z_]+)",/.exec(l)?.[1])
      .filter((v): v is string => Boolean(v));
    expect(inList.length, "extraí zero nomes da lista — a sonda cegou").toBeGreaterThan(5);

    expect(
      inList.includes(table),
      `\`${table}\` entrou em TABLES do rls-isolation. Ela é deny-all (RLS ligada, ` +
        "zero policies, grants revogados): lá o caso vai falhar com `permission denied`, " +
        "e criar policy para consertá-lo expõe o token pelo PostgREST. A prova dela é ESTE arquivo.",
    ).toBe(false);
  });
});

describe.each(TABLES)("PostgREST does not work `%s`", (table) => {
  it("the table EXISTS in the baseline — probe positive control", () => {
    const exists = sql(`
      select count(*) from information_schema.tables
       where table_schema = 'public' and table_name = '${table}';
    `).trim();
    expect(exists, `\`${table}\` não está no baseline — o kit self-host não a cria`).toBe("1");
  });

  it("`anon` has NO privileges", () => {
    expect(privilegesOf("anon", table)).toBe("NENHUM");
  });

  it("`authenticated` doesn't have it either — no screen reads this from the session client", () => {


    expect(privilegesOf("authenticated", table)).toBe("NENHUM");
  });

  it("`service_role` CONTINUES with privilege — positive control over the role they use", () => {


    const privileges = privilegesOf("service_role", table);
    expect(privileges).toContain("SELECT");
    expect(privileges).toContain("INSERT");
    expect(privileges).toContain("UPDATE");
  });

  it("`anon` is BARRED from reading — permission denied, not zero lines", () => {
    waitBlocked("anon", `select id from public.${table}`);
  });

  it("`authenticated` is BARRED when reading", () => {
    waitBlocked("authenticated", `select id from public.${table}`);
  });

  it("RLS is ON — the second step, for the day the grant returns", () => {
    const enabled = sql(`
      select relrowsecurity from pg_class where oid = 'public.${table}'::regclass;
    `).trim();
    expect(enabled, "RLS desligada: o revoke vira a única defesa").toBe("t");
  });

  it("there is no policy — serving this table was never the intention", () => {
    const howmany = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = '${table}';
    `).trim();
    expect(
      howmany,
      "alguém criou policy: a tabela passa a ser SERVIDA pelo PostgREST, e o token " +
        "fica atrás de uma regra em vez de atrás da ausência de privilégio",
    ).toBe("0");
  });

  it("is truly tenant-aware — `organization_id` NOT NULL with cascading FK", () => {
    const column = sql(`
      select is_nullable from information_schema.columns
       where table_schema = 'public' and table_name = '${table}'
         and column_name = 'organization_id';
    `).trim();
    expect(column, `\`${table}\` não tem organization_id`).toBe("NO");

    const cascata = sql(`
      select count(*) from information_schema.table_constraints tc
       join information_schema.referential_constraints rc
         on rc.constraint_name = tc.constraint_name
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = tc.constraint_name
       where tc.table_schema = 'public' and tc.table_name = '${table}'
         and tc.constraint_type = 'FOREIGN KEY'
         and kcu.column_name = 'organization_id'
         and rc.delete_rule = 'CASCADE';
    `).trim();
    expect(cascata, "a FK de organization_id não é ON DELETE CASCADE").not.toBe("0");
  });
});

describe("the token is recorded encrypted, and returned by decryption", () => {
  it("`access_token_encrypted` is bytea in both credential tables", () => {
    for (const table of ["ad_platform_connections", "ad_insights_connections"]) {
      const type = sql(`
        select data_type from information_schema.columns
         where table_schema = 'public' and table_name = '${table}'
           and column_name = 'access_token_encrypted';
      `).trim();
      expect(type, `${table}.access_token_encrypted não é bytea — o token cabe em claro`).toBe(
        "bytea",
      );
    }
  });
});
