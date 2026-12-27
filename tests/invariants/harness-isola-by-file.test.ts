import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";

const container = process.env.TEST_DB_CONTAINER;
const template = process.env.TEST_DB_TEMPLATE;
if (!container || !template) {
  throw new Error("TEST_DB_CONTAINER/TEST_DB_TEMPLATE ausentes — rode via `pnpm test:db`.");
}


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

describe("harness — the bank is new with each file (issue #207)", () => {
  it("the reset setupFile ran in this suite", () => {


    expect(process.env.DESKCOMM_INVARIANTS_DB_RESET).toBe("1");
  });

  it("the received bank is in the mold state — no neighbor lines", () => {
    expect(censo("postgres")).toBe(censo(template as string));
  });
});
