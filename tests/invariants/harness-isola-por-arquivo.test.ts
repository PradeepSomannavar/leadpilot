import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";

const container = process.env.TEST_DB_CONTAINER;
const template = process.env.TEST_DB_TEMPLATE;
if (!container || !template) {
  throw new Error("TEST_DB_CONTAINER/TEST_DB_TEMPLATE ausentes — rode via `pnpm test:db`.");
}

/** `tabela=linhas` de toda tabela NÃO VAZIA de public, mais auth.users. */
const CENSO = `
select 'auth.users=' || count(*) from auth.users;
select coalesce(string_agg(t || '=' || c, ' ' order by t), '(public vazio)') from (
  select c.relname as t,
         (xpath('/row/cnt/text()',
                query_to_xml(format('select count(*) as cnt from public.%I', c.relname),
                             false, true, '')))[1]::text::int as c
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
) s where c > 0;
`;

function censo(db: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container as string,
      "psql",
      "-U",
      "postgres",
      "-d",
      db,
      "-qtA",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      "-",
    ],
    { input: CENSO, encoding: "utf8" },
  ).trim();
}

describe("harness — o banco é novo a cada arquivo (issue #207)", () => {
  it("o setupFile de reset rodou nesta suíte", () => {
    // Se esta falha, `setupFiles` sumiu de vitest.db.config.ts: os 100 arquivos
    // voltaram a dividir um banco global e o veredito voltou a depender da ordem.
    expect(process.env.DESKCOMM_INVARIANTS_DB_RESET).toBe("1");
  });

  it("o banco recebido está no estado do molde — nenhuma linha de vizinho", () => {
    expect(censo("postgres")).toBe(censo(template as string));
  });
});
