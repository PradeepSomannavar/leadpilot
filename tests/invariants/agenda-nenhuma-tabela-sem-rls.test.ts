import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: query, encoding: "utf8" },
  ).trim();
}

function rows(query: string): string[] {
  return sql(query).split("\n").map((l) => l.trim()).filter((l) => l !== "");
}


const TENANT_AWARE = `
  select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id' and a.attnum > 0
   where n.nspname = 'public' and c.relkind = 'r'
   order by c.relname
`;

describe("completeness: no tenant-aware table without RLS", () => {
  it("the scan sees tables (vacuity guard)", () => {


    expect(rows(TENANT_AWARE).length).toBeGreaterThan(30);
  });

  it("every table with organization_id has row level security ON", () => {
    const without = rows(`${TENANT_AWARE.replace("order by c.relname", "")}
      and c.relrowsecurity = false order by c.relname`);
    expect(
      without,
      "Tabela com `organization_id` e SEM RLS: o service role a alcança e o " +
        "PostgREST também, com a anon key + o JWT de qualquer usuário logado. " +
        "Acrescente `alter table ... enable row level security` na migration.",
    ).toEqual([]);
  });

  it("every table with organization_id has at least ONE policy", () => {
    const without = rows(`
      select c.relname
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id'
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname like 'calendar%'
         and not exists (select 1 from pg_policies p
                          where p.schemaname = 'public' and p.tablename = c.relname)
       order by c.relname`);
    expect(without).toEqual([]);
  });

  it("no schedule table is reachable by `anon`", () => {
    const alcancaveis = rows(`
      select c.relname
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'calendar%'
         and has_table_privilege('anon', c.oid, 'SELECT')
       order by c.relname`);
    expect(alcancaveis).toEqual([]);
  });
});
