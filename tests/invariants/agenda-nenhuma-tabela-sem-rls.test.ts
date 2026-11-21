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

function linhas(query: string): string[] {
  return sql(query).split("\n").map((l) => l.trim()).filter((l) => l !== "");
}

/** Toda tabela de `public` que tem a coluna `organization_id`. */
const TENANT_AWARE = `
  select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id' and a.attnum > 0
   where n.nspname = 'public' and c.relkind = 'r'
   order by c.relname
`;

describe("completude: nenhuma tabela tenant-aware sem RLS", () => {
  it("a varredura enxerga tabelas (guarda de vacuidade)", () => {
    // Sem este caso, um `where` que não casa nada devolve lista vazia e o teste
    // abaixo passa medindo o vácuo — o modo de falha que esta base já pagou.
    expect(linhas(TENANT_AWARE).length).toBeGreaterThan(30);
  });

  it("toda tabela com organization_id tem row level security LIGADA", () => {
    const sem = linhas(`${TENANT_AWARE.replace("order by c.relname", "")}
      and c.relrowsecurity = false order by c.relname`);
    expect(
      sem,
      "Tabela com `organization_id` e SEM RLS: o service role a alcança e o " +
        "PostgREST também, com a anon key + o JWT de qualquer usuário logado. " +
        "Acrescente `alter table ... enable row level security` na migration.",
    ).toEqual([]);
  });

  it("toda tabela com organization_id tem ao menos UMA policy", () => {
    const sem = linhas(`
      select c.relname
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id'
       where n.nspname = 'public' and c.relkind = 'r'
         and c.relname like 'calendar%'
         and not exists (select 1 from pg_policies p
                          where p.schemaname = 'public' and p.tablename = c.relname)
       order by c.relname`);
    expect(sem).toEqual([]);
  });

  it("nenhuma tabela de agenda é alcançável por `anon`", () => {
    const alcancaveis = linhas(`
      select c.relname
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'calendar%'
         and has_table_privilege('anon', c.oid, 'SELECT')
       order by c.relname`);
    expect(alcancaveis).toEqual([]);
  });
});
