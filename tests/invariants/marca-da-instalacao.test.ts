import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLE = "platform_branding";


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

function privilegesOf(role: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public'
       and table_name = '${TABLE}'
       and grantee = '${role}';
  `).trim();
}

beforeAll(() => {
  sql(`delete from public.${TABLE};`);
});

afterAll(() => {
  sql(`delete from public.${TABLE};`);
});

describe("PostgREST does not fit the installation brand", () => {
  it("`anon` does not have ANY privileges — 0155 revoke is in the baseline", () => {
    expect(privilegesOf("anon")).toBe("NENHUM");
  });

  it("`authenticated` doesn't have it either — no screen reads this from the session client", () => {


    expect(privilegesOf("authenticated")).toBe("NENHUM");
  });

  it("`service_role` CONTINUES with privilege — positive probe control", () => {
    const privileges = privilegesOf("service_role");
    expect(privileges).toContain("SELECT");
    expect(privileges).toContain("INSERT");
    expect(privileges).toContain("UPDATE");
  });

  it("`anon` is BARRED from reading — permission denied, not zero lines", () => {
    waitBlocked("anon", `select id from public.${TABLE}`);
  });

  it("`authenticated` is BARRED when reading", () => {
    waitBlocked("authenticated", `select id from public.${TABLE}`);
  });

  it("`authenticated` is BARRED when writing", () => {
    waitBlocked(
      "authenticated",
      `insert into public.${TABLE} (id, app_name) values (1, 'invasor')`,
    );
  });

  it("the roles EXIST and `set role` works — void guard", () => {


    expect(errorUnder("anon", "select 1")).toBeNull();
    expect(errorUnder("authenticated", "select 1")).toBeNull();
  });
});

describe("the schema contract", () => {
  it("RLS is ON", () => {
    const enabled = sql(`
      select relrowsecurity from pg_class
       where oid = 'public.${TABLE}'::regclass;
    `).trim();
    expect(enabled).toBe("t");
  });

  it("and has ZERO policies — it's the explicit way of saying 'no one for PostgREST'", () => {
    const howmany = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and tablename = '${TABLE}';
    `).trim();
    expect(howmany).toBe("0");
  });

  it("It is NOT tenant-aware, and that is a decision", () => {
    const has = sql(`
      select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = '${TABLE}'
         and column_name = 'organization_id';
    `).trim();
    expect(has).toBe("0");
  });

  it("is SINGLETON — the second line is rejected by the bank, not by the discipline", () => {
    sql(`insert into public.${TABLE} (id, app_name) values (1, 'primeira');`);
    let error: string | null = null;
    try {
      sql(`insert into public.${TABLE} (id, app_name) values (2, 'segunda');`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error).toContain("platform_branding_singleton");
    sql(`delete from public.${TABLE};`);
  });

  it("`accent_hex` only accepts lowercase `#rrggbb` — or NULL", () => {
    sql(`delete from public.${TABLE};`);
    sql(`insert into public.${TABLE} (id, accent_hex) values (1, '#ff00aa');`);
    sql(`update public.${TABLE} set accent_hex = null where id = 1;`);

    for (const bad of ["#FFF", "#FFFFFF", "#ff00a", "ff00aa", "azul", "#ff00aa;"]) {
      let error: string | null = null;
      try {
        sql(`update public.${TABLE} set accent_hex = '${bad}' where id = 1;`);
      } catch (err) {
        error = motivoDoErro(err);
      }
      expect(error, `deveria recusar ${JSON.stringify(bad)}`).toContain(
        "platform_branding_accent_hex",
      );
    }
    sql(`delete from public.${TABLE};`);
  });

  it("`updated_at` trigger is in place, once", () => {
    const howMany = sql(`
      select count(*) from pg_trigger
       where tgrelid = 'public.${TABLE}'::regclass
         and tgname = 'trg_platform_branding_touch'
         and not tgisinternal;
    `).trim();
    expect(howMany).toBe("1");
  });

  it("and he actually STAMPS — existing is not functioning", () => {
    sql(`delete from public.${TABLE};`);
    sql(`insert into public.${TABLE} (id, app_name) values (1, 'antes');`);
    const before = sql(`select updated_at from public.${TABLE} where id = 1;`).trim();
    sql(`update public.${TABLE} set app_name = 'depois' where id = 1;`);
    const moreNew = sql(
      `select (select updated_at from public.${TABLE} where id = 1) > '${before}'::timestamptz;`,
    ).trim();
    expect(moreNew).toBe("t");
    sql(`delete from public.${TABLE};`);
  });
});
