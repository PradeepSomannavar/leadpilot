import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABLE = "crm_proposal_counters";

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

describe(`PostgREST does not work \`${TABLE}\``, () => {
  it("`authenticated` is BARRED from reading — permission denied, not zero lines", () => {
    waitBlocked("authenticated", `select * from public.${TABLE} limit 1`);
  });

  it("`authenticated` is BARRED when writing", () => {
    waitBlocked(
      "authenticated",
      `insert into public.${TABLE} (organization_id, ano, ultimo_numero) values (gen_random_uuid(), 2099, 1)`,
    );
  });

  it("`anon` is BARRED from reading — permission denied, not zero lines", () => {
    waitBlocked("anon", `select * from public.${TABLE} limit 1`);
  });

  it("RLS remains ON in the table (the absence of policy is not the only problem)", () => {
    const enabled = sql(`
      select relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname = '${TABLE}';
    `).trim();
    expect(enabled).toBe("t");
  });
});
