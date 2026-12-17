import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function rows(q: string): string[] {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-tA", "-c", q],
    { encoding: "utf8" },
  ).trim().split("\n").map((s) => s.trim()).filter(Boolean);
}

const COLUMNS_OF_CALENDAR = `
  select c.relname || '.' || a.attname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
   where n.nspname = 'public' and c.relkind = 'r'
     and (c.relname like 'calendar%' or c.relname = 'user_organizations')
`;

describe("the person's color is a trail", () => {
  it("the scan sees columns (void guard)", () => {
    expect(rows(`${COLUMNS_OF_CALENDAR} order by 1`).length).toBeGreaterThan(40);
  });

  it("user_organizations.calendar_trilha exists, is smallint and accepts 1..8", () => {
    const type = rows(`select data_type from information_schema.columns
                          where table_name='user_organizations' and column_name='calendar_trilha'`);
    expect(type).toEqual(["smallint"]);
    const check = rows(`select pg_get_constraintdef(oid) from pg_constraint
                           where conname = 'user_organizations_calendar_trilha_valida'`);
    expect(check.join(" ")).toContain("8");
  });

  it("both hex columns are GONE", () => {
    expect(rows(`${COLUMNS_OF_CALENDAR} and a.attname = 'calendar_color'`)).toEqual([]);
    expect(rows(`${COLUMNS_OF_CALENDAR} and c.relname = 'calendar_event_types' and a.attname = 'color'`)).toEqual([]);
  });

  it("and NO agenda column has a color face — not one that doesn't already exist", () => {


    const suspeitas = rows(`${COLUMNS_OF_CALENDAR}
      and (a.attname like '%color%' or a.attname like '%cor\\_%' or a.attname like '%\\_cor')
      order by 1`);
    expect(suspeitas).toEqual([]);
  });
});
